using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>`draft.save`: stores the caller's Markdown as his draft (contract §6.8.3).</summary>
    internal static class DraftSave
    {
        /// <summary>What a draft of a record that is not saved yet is asked for before it is replaced.</summary>
        private static readonly string[] UnboundColumns =
        {
            TextColumns.Sequence,
            TextColumns.Size,
            TextColumns.ExpiresOn,
        };

        public static RequestOutcome Run(RequestContext request)
        {
            RowValues input = request.Request;
            bool forRecord = request.RecordId != null;
            var checks = new FieldChecks(request);
            if (!checks.Enabled())
            {
                return RequestOutcome.Rejected(TextErrors.ColumnNotEnabled);
            }

            // With the cache: the draft is the caller's own, and what adopts asks anew.
            if (!checks.Supported(false))
            {
                return RequestOutcome.Rejected(TextErrors.ColumnNotSupported);
            }

            if (forRecord)
            {
                if (!checks.Readable())
                {
                    return RequestOutcome.Rejected(TextErrors.HostNotReadable);
                }

                if (!checks.Writable())
                {
                    return RequestOutcome.Rejected(TextErrors.HostNotWritable);
                }
            }
            else if (!checks.MayCreate())
            {
                return RequestOutcome.Rejected(TextErrors.HostCreateDenied);
            }

            string markdown = input.Text(TextColumns.Markdown) ?? string.Empty;
            if (!PlainText.WithinLimit(markdown))
            {
                return RequestOutcome.Rejected(TextErrors.MarkdownTooLong);
            }

            // Stored unchanged, character for character; a missing value is the empty directory.
            string data = input.Text(TextColumns.Data) ?? Directory.Empty;
            if (!Directory.IsUnambiguous(data))
            {
                return RequestOutcome.Rejected(TextErrors.NameConflict);
            }

            string key = forRecord
                ? TextKeys.Draft(request.Table, request.RecordId, request.Field, request.Caller)
                : TextKeys.UnboundDraft(request.Caller, request.Table, request.DraftId, request.Field);
            TextRow found = request.Rows.Find(key, forRecord ? Adoption.DraftColumns : UnboundColumns);

            // A dead draft under the same key counts as none and is overwritten.
            TextRow live = Adoption.Live(request, found);
            int sequence = input.Number(TextColumns.Sequence) ?? 0;
            if (live != null && sequence <= (live.Values.Number(TextColumns.Sequence) ?? 0))
            {
                return RequestOutcome.Rejected(
                    TextErrors.DraftOutdated,
                    SequenceResult(live.Values.Number(TextColumns.Sequence) ?? 0));
            }

            if (!forRecord && live == null && UnboundDraftLimitReached(request))
            {
                return RequestOutcome.Rejected(TextErrors.LimitDrafts);
            }

            // With a draft id there is no stored plain text to compare with.
            bool matches = forRecord
                && PlainText.HashFits(input.Text(TextColumns.PlainHash), checks.Record.PlainText);

            // Decided before the first write, written after the last rejection (§6.10).
            TextRow fieldStateFound = null;
            bool adoptsReplaced = forRecord
                && !matches
                && live != null
                && Adoption.AllowsReplaced(request, checks, live, out fieldStateFound);

            // What the draft takes up: UTF-16 units of what is stored, times two.
            long sizeExact = ((long)markdown.Length + data.Length) * 2;
            int size = sizeExact > int.MaxValue ? int.MaxValue : (int)sizeExact;
            int growth = size - (live == null ? 0 : live.Values.Number(TextColumns.Size) ?? 0);
            if (growth > 0 && !CountUsage(request, growth))
            {
                return RequestOutcome.Rejected(TextErrors.LimitDailyBytes);
            }

            // The field state, then the draft: it is overwritten below and never deleted.
            if (adoptsReplaced)
            {
                Adoption.WriteFieldState(request, fieldStateFound, live);
            }

            DateTime expires = request.Now.AddHours(TextLimits.DraftTtlHours);
            var values = new RowValues()
                .Set(TextColumns.RecordTable, request.Table)
                .Set(TextColumns.SourceField, request.Field)
                .Set(TextColumns.RecordId, forRecord ? request.RecordId : null)
                .Set(TextColumns.DraftId, forRecord ? null : request.DraftId)
                .Set(TextColumns.ActorUserId, request.Caller)
                .Set(TextColumns.PlainHash, input.Text(TextColumns.PlainHash))
                .Set(TextColumns.Sequence, sequence)
                .Set(TextColumns.RulesVersion, input.Number(TextColumns.RulesVersion))
                .Set(TextColumns.Version, input.Number(TextColumns.Version))
                .Set(TextColumns.Markdown, markdown.Length == 0 ? null : markdown)
                .Set(TextColumns.Data, data)
                .Set(TextColumns.Size, size)
                .Set(TextColumns.SavedOn, request.Now)
                .Set(TextColumns.ExpiresOn, expires);
            request.Rows.Write(found, RowKinds.Draft, key, values);
            return RequestOutcome.Done(new JsonText()
                .BeginObject()
                .Member("matchesStored", matches)
                .Member("expiresOn", expires)
                .Member("sequence", sequence)
                .EndObject()
                .ToString());
        }

        public static string SequenceResult(int sequence)
        {
            return new JsonText().BeginObject().Member("sequence", sequence).EndObject().ToString();
        }

        /// <summary>`LIMIT_DRAFTS`: the search delivers as many rows as it asks for at most.</summary>
        private static bool UnboundDraftLimitReached(RequestContext request)
        {
            string beginning = TextKeys.UnboundDraftsOfUser(request.Caller);
            IReadOnlyList<TextRow> drafts = request.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(beginning),
                GenuineFor = request.Rows.SystemUserId,
                ExpiresAfter = request.Now,
                Most = SearchSpecs.UnboundDraftsOfCaller.Most,
                Columns = new[] { TextColumns.Key },
            });
            int counted = 0;
            foreach (TextRow draft in drafts)
            {
                counted += TextKeys.BeginsWith(draft.Key, beginning) ? 1 : 0;
            }

            return counted >= SearchSpecs.UnboundDraftsOfCaller.Most;
        }

        /// <summary>
        /// Counts what the request stores in addition, in the caller's usage row of the day.
        /// The row is written before it is read: that write is the lock, and requests of one
        /// user that meet here queue up. False: the daily amount would be exceeded; the lock
        /// write stays, nothing else does.
        /// </summary>
        private static bool CountUsage(RequestContext request, int growth)
        {
            string key = TextKeys.Usage(request.Caller, request.Now);
            TextRow found = request.Rows.Find(key);
            var created = new RowValues()
                .Set(TextColumns.ActorUserId, request.Caller)
                .Set(TextColumns.Size, 0)
                .Set(TextColumns.SavedOn, request.Now)
                .Set(TextColumns.ExpiresOn, request.Now.Date.AddHours(TextLimits.UsageRowTtlHours));
            Guid id = request.Rows.WriteLocking(
                found,
                RowKinds.Usage,
                key,
                new RowValues().Set(TextColumns.SavedOn, request.Now),
                created);

            TextRow locked = request.Rows.Find(key, TextColumns.Size);
            long used = locked == null ? 0 : locked.Values.Number(TextColumns.Size) ?? 0;
            if (used + growth > TextLimits.DailyBytesPerUser)
            {
                return false;
            }

            request.Rows.WriteLocked(id, new RowValues()
                .Set(TextColumns.Size, (int)(used + growth))
                .Set(TextColumns.SavedOn, request.Now));
            return true;
        }
    }

    /// <summary>`draft.commit`: turns the caller's draft into the valid version (contract §6.8.4).</summary>
    internal static class DraftCommit
    {
        public static RequestOutcome Run(RequestContext request)
        {
            var checks = new FieldChecks(request);
            string refused = checks.EnabledSupportedReadable(true);
            if (refused != null)
            {
                return RequestOutcome.Rejected(refused);
            }

            if (!Adoption.PlainLengthAllowed(checks.Record))
            {
                return RequestOutcome.Rejected(TextErrors.MarkdownTooLong);
            }

            TextRow draft = Adoption.Live(request, request.Rows.Find(
                TextKeys.Draft(request.Table, request.RecordId, request.Field, request.Caller),
                Adoption.DraftColumns));
            if (draft == null)
            {
                return RequestOutcome.Rejected(TextErrors.DraftNotFound);
            }

            // Steps 6 and 7 ask whether the request means the draft that is stored.
            int? sequence = request.Request.Number(TextColumns.Sequence);
            int stored = draft.Values.Number(TextColumns.Sequence) ?? 0;
            if (sequence.HasValue && sequence.Value != stored)
            {
                return RequestOutcome.Rejected(TextErrors.DraftOutdated, DraftSave.SequenceResult(stored));
            }

            if (request.Request.Number(TextColumns.Version) != draft.Values.Number(TextColumns.Version))
            {
                return RequestOutcome.Rejected(TextErrors.VersionConflict);
            }

            if (!Adoption.HashMatches(draft, checks.Record))
            {
                return RequestOutcome.Rejected(TextErrors.HashMismatch);
            }

            TextRow fieldStateFound = request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                Adoption.FieldStateColumns);
            TextRow fieldState = request.Rows.Genuine(fieldStateFound);
            if (!Adoption.EditorMay(checks, draft, fieldState))
            {
                return RequestOutcome.Rejected(TextErrors.CommitDenied);
            }

            if (!Adoption.VersionCurrent(draft, fieldState, checks.Record))
            {
                return RequestOutcome.Rejected(TextErrors.VersionConflict);
            }

            int version = Adoption.Adopt(request, fieldStateFound, draft);
            return RequestOutcome.Done(new JsonText().BeginObject().Member("version", version).EndObject().ToString());
        }
    }

    /// <summary>`draft.bind`: the draft of a record that was new becomes the draft of the saved record (contract §6.8.5).</summary>
    internal static class DraftBind
    {
        public static RequestOutcome Run(RequestContext request)
        {
            var checks = new FieldChecks(request);
            string refused = checks.EnabledSupportedReadable(true);
            if (refused != null)
            {
                return RequestOutcome.Rejected(refused);
            }

            TextRow unbound = Adoption.Live(request, request.Rows.Find(
                TextKeys.UnboundDraft(request.Caller, request.Table, request.DraftId, request.Field),
                Adoption.DraftColumns));
            if (unbound == null)
            {
                return RequestOutcome.Rejected(TextErrors.DraftNotFound);
            }

            TextRow fieldStateFound = request.Rows.Find(
                TextKeys.FieldState(request.Table, request.RecordId, request.Field),
                Adoption.FieldStateColumns);
            TextRow fieldState = request.Rows.Genuine(fieldStateFound);
            if (!Adoption.EditorMay(checks, unbound, fieldState))
            {
                return RequestOutcome.Rejected(TextErrors.BindDenied);
            }

            string boundKey = TextKeys.Draft(request.Table, request.RecordId, request.Field, request.Caller);
            TextRow boundFound = request.Rows.Find(boundKey);
            bool commit = Adoption.PlainLengthAllowed(checks.Record)
                && Adoption.HashMatches(unbound, checks.Record)
                && Adoption.VersionCurrent(unbound, fieldState, checks.Record);

            // Writes in the order of the contract: the field state, then `d|…` before `dn|…`.
            int version = 0;
            if (commit)
            {
                version = Adoption.WriteFieldState(request, fieldStateFound, unbound);

                // A draft of the caller that lies there is deleted, whatever its number.
                TextRow replaced = request.Rows.Genuine(boundFound);
                if (replaced != null)
                {
                    request.Rows.Delete(replaced);
                }
            }
            else
            {
                // Everything stays as it is but the record: binding is no save.
                RowValues bound = new RowValues();
                foreach (string column in Adoption.DraftColumns)
                {
                    bound[column] = unbound.Values[column];
                }

                bound[TextColumns.RecordId] = request.RecordId;
                bound[TextColumns.DraftId] = null;
                request.Rows.Write(boundFound, RowKinds.Draft, boundKey, bound);
            }

            request.Rows.Delete(unbound);
            return RequestOutcome.Done(new JsonText()
                .BeginObject()
                .Member("bound", true)
                .Member("committed", commit)
                .Member("version", version)
                .Member("images", 0)
                .EndObject()
                .ToString());
        }
    }
}
