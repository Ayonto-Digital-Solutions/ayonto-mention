using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.Json;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The state of the clean-up as the lock row `x|cleanup` holds it (contract §8.1).
    /// A state that cannot be read or lacks a field counts as the empty state.
    /// </summary>
    internal sealed class CleanupState
    {
        private readonly Dictionary<string, string> _cursors = new Dictionary<string, string>(StringComparer.Ordinal);

        public DateTime? RunStartedOn { get; set; }

        public bool RunOpen { get; set; }

        public DateTime? LastCallOn { get; set; }

        public DateTime? LastFinishedOn { get; set; }

        /// <summary>For every phase the open run has not finished: the last key it handled, or the empty text.</summary>
        public Dictionary<string, string> Cursors
        {
            get { return _cursors; }
        }

        public static CleanupState Read(string data)
        {
            var state = new CleanupState();
            JsonValue json;
            string problem;
            if (string.IsNullOrEmpty(data)
                || !JsonReader.TryRead(data, out json, out problem)
                || json.Kind != JsonKind.Object)
            {
                return state;
            }

            DateTime? started;
            DateTime? lastCall;
            DateTime? finished;
            bool open;
            JsonValue cursors = json.Member("cursors");
            if (!TryReadTime(json.Member("runStartedOn"), out started)
                || !TryReadTime(json.Member("lastCallOn"), out lastCall)
                || !TryReadTime(json.Member("lastFinishedOn"), out finished)
                || json.Member("runOpen") == null
                || !json.Member("runOpen").TryReadBoolean(out open)
                || cursors == null
                || cursors.Kind != JsonKind.Object)
            {
                return state;
            }

            foreach (KeyValuePair<string, JsonValue> cursor in cursors.Members)
            {
                string key;
                if (!cursor.Value.TryReadString(out key) || Phase(cursor.Key) == null)
                {
                    return new CleanupState();
                }

                state._cursors[cursor.Key] = key;
            }

            state.RunStartedOn = started;
            state.RunOpen = open;
            state.LastCallOn = lastCall;
            state.LastFinishedOn = finished;
            return state;
        }

        public string Write()
        {
            var text = new JsonText()
                .BeginObject()
                .Member("runStartedOn", RunStartedOn)
                .Member("runOpen", RunOpen)
                .Name("cursors").BeginObject();
            foreach (CleanupPhaseSpec phase in CleanupSpecs.Phases)
            {
                string cursor;
                if (_cursors.TryGetValue(phase.Name, out cursor))
                {
                    text.Member(phase.Name, cursor);
                }
            }

            return text.EndObject()
                .Member("lastCallOn", LastCallOn)
                .Member("lastFinishedOn", LastFinishedOn)
                .EndObject()
                .ToString();
        }

        /// <summary>
        /// The two rules for `skipped`: (a) no run is open and the last one began less than
        /// 60 minutes from now, or (b) the last call that worked began less than 10 seconds
        /// from now.
        /// </summary>
        public bool Skips(DateTime now)
        {
            bool tooSoonForARun = !RunOpen
                && IsCloserThan(RunStartedOn, now, TimeSpan.FromMinutes(TextLimits.CleanupIntervalMinutes));
            return tooSoonForARun
                || IsCloserThan(LastCallOn, now, TimeSpan.FromSeconds(TextLimits.CleanupCallGapSeconds));
        }

        /// <summary>
        /// Whether the time lies less than this far from now, before it or after it.
        ///
        /// A stored time can be ahead of now for two reasons. A call reads the clock before
        /// it waits at the lock, and then finds the times of the call that held it, moments
        /// ahead: that was just now. Or the clock was set back, and the time is further
        /// away: waiting for the clock to catch up could take any time.
        /// </summary>
        private static bool IsCloserThan(DateTime? time, DateTime now, TimeSpan limit)
        {
            return time.HasValue && (now - time.Value).Duration() < limit;
        }

        /// <summary>Due: a run is open, there has been none, or the last one began at least 24 hours from now.</summary>
        public bool IsDue(DateTime now)
        {
            return RunOpen || !IsCloserThan(RunStartedOn, now, TimeSpan.FromHours(TextLimits.CleanupDueHours));
        }

        /// <summary>
        /// Overdue: the last finished run is at least 7 days from now. While none has
        /// finished, the time the column's own settings row was created counts; without such
        /// a row it is not overdue.
        /// </summary>
        public bool IsOverdue(DateTime now, DateTime? settingsRowCreatedOn)
        {
            DateTime? since = LastFinishedOn ?? settingsRowCreatedOn;
            return since.HasValue && !IsCloserThan(since, now, TimeSpan.FromDays(TextLimits.CleanupOverdueDays));
        }

        public static CleanupPhaseSpec Phase(string name)
        {
            foreach (CleanupPhaseSpec phase in CleanupSpecs.Phases)
            {
                if (string.Equals(phase.Name, name, StringComparison.Ordinal))
                {
                    return phase;
                }
            }

            return null;
        }

        private static bool TryReadTime(JsonValue value, out DateTime? time)
        {
            time = null;
            if (value == null)
            {
                return false;
            }

            if (value.Kind == JsonKind.Null)
            {
                return true;
            }

            string text;
            DateTime read;
            if (!value.TryReadString(out text) || !JsonText.TryReadTime(text, out read))
            {
                return false;
            }

            time = read;
            return true;
        }
    }

    /// <summary>
    /// `cleanup.run`: removes a portion of what is dead under the contract (§8.1).
    ///
    /// One call looks at a bounded number of rows and changes a bounded number, split
    /// evenly over the phases the run has not finished, so that no phase starves the
    /// others. The lock row carries the state; writing it is the lock.
    /// </summary>
    internal static class CleanupRun
    {
        public const string Skipped = "skipped";
        public const string Running = "running";
        public const string Finished = "finished";

        private const string Usage = "usage";
        private const string StalePhase = "stale";
        private const string Draft = "draft";
        private const string MentionPhase = "mention";
        private const string RequestPhase = "request";

        public static RequestOutcome Run(RequestContext request)
        {
            ServiceRows rows = request.Rows;
            DateTime now = request.Now;

            // 1. Read without the lock. A planted row counts as none.
            TextRow found = rows.Find(CleanupSpecs.LockKey, TextColumns.Data);
            TextRow own = rows.Genuine(found);
            if (own != null && CleanupState.Read(own.Values.Text(TextColumns.Data)).Skips(now))
            {
                return Answer(Skipped, 0, 0);
            }

            // 2. Lock: a write without a check of the row version. A second call waits here.
            Guid lockId = rows.WriteLocking(
                found,
                RowKinds.Maintenance,
                CleanupSpecs.LockKey,
                new RowValues().Set(TextColumns.SavedOn, now),
                new RowValues().Set(TextColumns.Data, new CleanupState().Write()).Set(TextColumns.SavedOn, now));

            // 3. Read the state under the lock and ask the two rules again.
            TextRow locked = rows.Genuine(rows.Find(CleanupSpecs.LockKey, TextColumns.Data));
            CleanupState state = CleanupState.Read(locked == null ? null : locked.Values.Text(TextColumns.Data));
            if (state.Skips(now))
            {
                return Answer(Skipped, 0, 0);
            }

            // 4. Work.
            if (!state.RunOpen)
            {
                state.RunStartedOn = now;
                state.RunOpen = true;
                state.Cursors.Clear();
                foreach (CleanupPhaseSpec phase in CleanupSpecs.Phases)
                {
                    state.Cursors[phase.Name] = string.Empty;
                }
            }

            state.LastCallOn = now;
            var open = new List<CleanupPhaseSpec>();
            foreach (CleanupPhaseSpec phase in CleanupSpecs.Phases)
            {
                if (state.Cursors.ContainsKey(phase.Name))
                {
                    open.Add(phase);
                }
            }

            int deleted = 0;
            int emptied = 0;
            if (open.Count > 0)
            {
                // Equal shares, rounded down. What a phase does not need is forfeited.
                int look = TextLimits.CleanupScanRowsPerCall / open.Count;
                int change = TextLimits.CleanupRowsPerCall / open.Count;
                var supported = new Dictionary<string, HostColumn>(StringComparer.Ordinal);
                foreach (CleanupPhaseSpec phase in open)
                {
                    var pass = new PhasePass(request, phase, state.Cursors[phase.Name], look, change, supported);
                    bool through = pass.Run();
                    deleted += pass.Deleted;
                    emptied += pass.Emptied;
                    if (through)
                    {
                        state.Cursors.Remove(phase.Name);
                    }
                    else
                    {
                        state.Cursors[phase.Name] = pass.Cursor;
                    }
                }
            }

            string answer = Running;
            if (state.Cursors.Count == 0)
            {
                state.RunOpen = false;
                state.LastFinishedOn = now;
                answer = Finished;
            }

            // 5. Write the state.
            rows.WriteLocked(lockId, new RowValues().Set(TextColumns.Data, state.Write()).Set(TextColumns.SavedOn, now));
            return Answer(answer, deleted, emptied);
        }

        private static RequestOutcome Answer(string state, int deleted, int emptied)
        {
            return RequestOutcome.Done(new JsonText()
                .BeginObject()
                .Member("state", state)
                .Member("deleted", deleted)
                .Member("emptied", emptied)
                .EndObject()
                .ToString());
        }

        /// <summary>One phase in one call: from its cursor on, until its share is used up or its key ranges end.</summary>
        private sealed class PhasePass
        {
            private readonly RequestContext _request;
            private readonly CleanupPhaseSpec _phase;
            private readonly Dictionary<string, HostColumn> _supported;
            private int _look;
            private int _change;

            public PhasePass(
                RequestContext request,
                CleanupPhaseSpec phase,
                string cursor,
                int look,
                int change,
                Dictionary<string, HostColumn> supported)
            {
                _request = request;
                _phase = phase;
                _look = look;
                _change = change;
                _supported = supported;
                Cursor = cursor ?? string.Empty;
            }

            /// <summary>The last key the phase handled.</summary>
            public string Cursor { get; private set; }

            public int Deleted { get; private set; }

            public int Emptied { get; private set; }

            /// <summary>True if the phase went through all of its key ranges.</summary>
            public bool Run()
            {
                // The cursor's own beginning says which key range the phase is in.
                int range = 0;
                for (int index = 0; index < _phase.KeyPrefixes.Count; index++)
                {
                    if (TextKeys.BeginsWithInAnyCase(Cursor, TextKeys.Range(_phase.KeyPrefixes[index])))
                    {
                        range = index;
                    }
                }

                string after = Cursor.Length == 0 ? null : Cursor;
                for (; range < _phase.KeyPrefixes.Count; range++)
                {
                    string beginning = TextKeys.Range(_phase.KeyPrefixes[range]);
                    if (_look <= 0)
                    {
                        return false;
                    }

                    int asked = _look;
                    IReadOnlyList<TextRow> rows = _request.Rows.Query(Query(beginning, after, asked));
                    _look -= rows.Count;
                    foreach (TextRow row in rows)
                    {
                        if (BelongsToRange(row, beginning) && !Handle(row))
                        {
                            return false;
                        }

                        Cursor = row.Key;
                    }

                    if (rows.Count >= asked)
                    {
                        // The share of rows to look at is used up; whether the range ends here nobody knows.
                        return false;
                    }

                    after = null;
                }

                return true;
            }

            /// <summary>
            /// The pattern is the access path, not the proof: the key is compared again. The
            /// database finds a key in any case, and the plug-in writes none with a capital
            /// letter. So a row of its own counts only under the exact beginning, and one
            /// that is not its own also under a beginning that differs in case.
            /// </summary>
            private bool BelongsToRange(TextRow row, string beginning)
            {
                return TextKeys.BeginsWith(row.Key, beginning)
                    || (!row.IsGenuine(_request.Rows.SystemUserId) && TextKeys.BeginsWithInAnyCase(row.Key, beginning));
            }

            private RowQuery Query(string beginning, string after, int most)
            {
                bool stale = string.Equals(_phase.Name, StalePhase, StringComparison.Ordinal);
                bool mention = string.Equals(_phase.Name, MentionPhase, StringComparison.Ordinal);
                var columns = new List<string> { TextColumns.Key, TextColumns.ExpiresOn };
                if (stale)
                {
                    columns.Add(TextColumns.StaleSince);
                    columns.Add(TextColumns.RecordTable);
                    columns.Add(TextColumns.RecordId);
                    columns.Add(TextColumns.SourceField);
                }

                if (mention)
                {
                    columns.Add(TextColumns.DeliveryRequestedOn);
                    foreach (KeyValuePair<string, string> status in DeliverySpecs.StatusColumns)
                    {
                        columns.Add(status.Value);
                    }
                }

                return new RowQuery
                {
                    KeyPattern = TextKeys.BeginsWithPattern(beginning),
                    KeyAfter = after,
                    Order = RowOrder.KeyAscending,
                    Most = most,
                    Columns = columns,

                    // A field state that was emptied does not come up again.
                    WithMarkdownOrNotOwnedBy = stale ? (Guid?)_request.Rows.SystemUserId : null,

                    // Nor does a mention that is settled.
                    ToSettle = mention ? new MentionsToSettle(_request.Rows.SystemUserId, RequestedBefore) : null,
                };
            }

            /// <summary>False if the row needs a change and the share of changes is used up.</summary>
            private bool Handle(TextRow row)
            {
                switch (_phase.Name)
                {
                    case Usage:
                    case Draft:
                        return !(row.IsExpired(_request.Now) || !row.IsGenuine(_request.Rows.SystemUserId)) || Delete(row);

                    case RequestPhase:
                        bool withoutExpiryAndOld = !row.Values.Time(TextColumns.ExpiresOn).HasValue
                            && row.CreatedOn.HasValue
                            && _request.Now - row.CreatedOn.Value > TimeSpan.FromMinutes(TextLimits.RequestTtlMinutes);
                        return !(row.IsExpired(_request.Now) || withoutExpiryAndOld) || Delete(row);

                    case StalePhase:
                        return HandleFieldState(row);

                    case MentionPhase:
                        return HandleMention(row);

                    default:
                        return true;
                }
            }

            private bool HandleFieldState(TextRow row)
            {
                if (!row.IsGenuine(_request.Rows.SystemUserId))
                {
                    return Delete(row);
                }

                string table = row.Values.Text(TextColumns.RecordTable);
                string field = row.Values.Text(TextColumns.SourceField);
                string recordId = row.Values.Text(TextColumns.RecordId);

                // Before any host table is read: the metadata, without the cache, once per
                // table and column in a call. A lookup that fails ends the call; it is not
                // an answer, and emptying cannot be taken back.
                HostColumn column = null;
                if (TextKeys.IsName(table) && TextKeys.IsName(field) && TextKeys.IsId(recordId))
                {
                    string name = table + "|" + field;
                    if (!_supported.TryGetValue(name, out column))
                    {
                        column = _request.Services.Metadata.Find(table, field, _request.Now, true);
                        _supported[name] = column;
                    }
                }

                if (column == null || !column.Supported)
                {
                    // At once, without the seven days and without reading the host table.
                    return Empty(row, null);
                }

                DateTime? since = row.Values.Time(TextColumns.StaleSince);
                if (!since.HasValue || _request.Now - since.Value <= FieldRead.StaleLifetime)
                {
                    return true;
                }

                // Here the plug-in acts without a caller: a query as SYSTEM on the primary key.
                if (_change <= 0)
                {
                    // Nothing may be changed any more: the host table is not read for nothing.
                    return false;
                }

                HostRecord record = _request.Services.Hosts.Find(column, recordId, null);
                return Empty(row, record);
            }

            /// <summary>A delivery that was asked for before this moment and still waits has failed.</summary>
            private DateTime RequestedBefore
            {
                get { return _request.Now.AddHours(-TextLimits.PendingDeliveryHours); }
            }

            /// <summary>
            /// Settles a mention: what hangs has failed, and an e-mail that was handed over is
            /// confirmed. Both can hold at once; the row is written once. An e-mail that is
            /// still on its way leaves its row as it is and uses up no share of changes. A
            /// mention itself is never deleted, only a planted row.
            /// </summary>
            private bool HandleMention(TextRow row)
            {
                if (!row.IsGenuine(_request.Rows.SystemUserId))
                {
                    return Delete(row);
                }

                var changes = new RowValues();
                DateTime? requested = row.Values.Time(TextColumns.DeliveryRequestedOn);
                if (requested.HasValue && requested.Value < RequestedBefore)
                {
                    foreach (KeyValuePair<string, string> status in DeliverySpecs.StatusColumns)
                    {
                        bool share = string.Equals(status.Key, DeliverySpecs.Share, StringComparison.Ordinal);
                        if (row.Values.Number(status.Value) == (share ? ShareStatuses.Pending : ChannelStatuses.Pending))
                        {
                            changes[status.Value] = share ? ShareStatuses.Failed : ChannelStatuses.Failed;
                        }
                    }
                }

                bool sending = row.Values.Number(TextColumns.EmailStatus) == ChannelStatuses.Sending;
                if (changes.Count == 0 && !sending)
                {
                    return true;
                }

                if (changes.Count > 0 && _change <= 0)
                {
                    // Nothing may be changed any more: nothing is read again for it either.
                    return false;
                }

                // As with the versions: what has changed since the search is left alone.
                TextRow own = _request.Rows.Genuine(_request.Rows.Find(row.Key, TextColumns.Data));
                if (own == null || !string.Equals(own.VersionForWrite(), row.VersionForWrite(), StringComparison.Ordinal))
                {
                    return true;
                }

                MentionData data = MentionData.Read(own.Values.Text(TextColumns.Data));
                SentMail mail = sending ? SentMails.Find(_request, data) : SentMail.Waiting;
                if (changes.Count == 0 && mail == SentMail.Waiting)
                {
                    return true;
                }

                if (_change <= 0)
                {
                    return false;
                }

                _change--;
                foreach (KeyValuePair<string, string> status in DeliverySpecs.StatusColumns)
                {
                    if (changes.Contains(status.Value))
                    {
                        data.End(status.Key, _request.Now, DeliverySpecs.TimedOut);
                    }
                }

                if (mail != SentMail.Waiting)
                {
                    SentMails.Settle(_request, mail, data, changes);
                }

                _request.Services.Rows.Update(own.Id, changes.Set(TextColumns.Data, data.Write()), own.VersionForWrite());
                return true;
            }

            private bool Delete(TextRow row)
            {
                if (_change <= 0)
                {
                    return false;
                }

                _change--;
                _request.Rows.Delete(row);
                Deleted++;
                return true;
            }

            /// <summary>
            /// Empties the version: no Markdown, empty directory, hash of the empty text, the
            /// next version number. If the record is there and the version fits it again, only
            /// the mark is taken back, and that does not count as emptied.
            ///
            /// The decision was made on the row as the search delivered it. A row that has
            /// changed since, or is gone, is left alone: what is there now may be the valid
            /// version somebody adopted in between, and emptying it cannot be taken back.
            /// </summary>
            private bool Empty(TextRow row, HostRecord record)
            {
                if (_change <= 0)
                {
                    return false;
                }

                TextRow own = _request.Rows.Genuine(_request.Rows.Find(row.Key, TextColumns.Version, TextColumns.PlainHash));
                if (own == null || !string.Equals(own.VersionForWrite(), row.VersionForWrite(), StringComparison.Ordinal))
                {
                    return true;
                }

                _change--;
                if (record != null
                    && PlainText.WithinLimit(record.PlainText)
                    && PlainText.HashFits(own.Values.Text(TextColumns.PlainHash), record.PlainText))
                {
                    _request.Services.Rows.Update(own.Id, new RowValues().Set(TextColumns.StaleSince, null), own.VersionForWrite());
                    return true;
                }

                _request.Services.Rows.Update(
                    own.Id,
                    new RowValues()
                        .Set(TextColumns.Markdown, null)
                        .Set(TextColumns.Data, Directory.Empty)
                        .Set(TextColumns.PlainHash, PlainText.Hash(string.Empty))
                        .Set(TextColumns.Version, (own.Values.Number(TextColumns.Version) ?? 0) + 1)
                        .Set(TextColumns.ActorUserId, TextKeys.IdText(_request.Rows.SystemUserId))
                        .Set(TextColumns.RulesVersion, TextRules.RulesVersion)
                        .Set(TextColumns.SavedOn, _request.Now)
                        .Set(TextColumns.StaleSince, null),
                    own.VersionForWrite());
                Emptied++;
                return true;
            }
        }
    }
}
