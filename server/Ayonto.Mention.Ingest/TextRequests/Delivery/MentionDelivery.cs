using System;
using System.Collections.Generic;
using System.Linq;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>How a channel ended: its status, and for some of them why.</summary>
    internal sealed class ChannelEnd
    {
        private const string SkippedStatus = "skipped";

        private ChannelEnd(int status, string code, Exception cause)
        {
            Status = status;
            Code = code;
            Cause = cause;
        }

        public int Status { get; }

        /// <summary>A code of the contract, or null.</summary>
        public string Code { get; }

        /// <summary>For `INTERNAL`: what was thrown.</summary>
        public Exception Cause { get; }

        public static ChannelEnd With(int status)
        {
            return new ChannelEnd(status, null, null);
        }

        /// <summary>
        /// The end a code stands for. The share knows no `skipped`: it becomes `none`
        /// (contract §10.2, `run.skippedShare`).
        /// </summary>
        public static ChannelEnd Because(string channel, string code)
        {
            return Because(channel, code, null);
        }

        public static ChannelEnd Unexpected(string channel, Exception cause)
        {
            return Because(channel, DeliverySpecs.Internal, cause);
        }

        private static ChannelEnd Because(string channel, string code, Exception cause)
        {
            bool share = string.Equals(channel, DeliverySpecs.Share, StringComparison.Ordinal);
            foreach (DeliveryCodeSpec known in DeliverySpecs.Codes)
            {
                if (!string.Equals(known.Code, code, StringComparison.Ordinal))
                {
                    continue;
                }

                bool skipped = string.Equals(known.Status, SkippedStatus, StringComparison.Ordinal);
                int status = share
                    ? (skipped ? ShareStatuses.None : ShareStatuses.Failed)
                    : (skipped ? ChannelStatuses.Skipped : ChannelStatuses.Failed);
                return new ChannelEnd(status, code, cause);
            }

            throw new ArgumentException("not a code of the contract", nameof(code));
        }
    }

    /// <summary>
    /// One run of the step `delivery` for one mention (contract §10.2).
    ///
    /// The order is the rule: what holds for every channel first, then the channels one
    /// after the other, and at the end one write that says what became of them. In between
    /// there are only the two that say what is about to be: `granted` before a share
    /// (<see cref="MentionShare"/>), `sending` before an e-mail (<see cref="MentionEmail"/>).
    ///
    /// Each channel is tried at most once, and what one of them throws stops none of the
    /// others.
    ///
    /// **A run that finds the e-mail tried already delivers nothing.** The run before it broke
    /// off or is still at work, and a message could go out twice. It confirms the e-mail and
    /// gives up what has been waiting for too long; all else waits for that time to come.
    ///
    /// **Who delivers writes in any case, who clears up only what is still true.** What was
    /// sent only the delivering run knows, so it does not look at the row version. The other
    /// one works on a row that can belong to a run which is still at work.
    /// </summary>
    internal sealed class MentionDelivery
    {
        private const string ExpiryDays = "mentions.inApp.expiryDays";
        private const int SecondsPerDay = 86400;

        private static readonly string[] MentionColumns =
        {
            TextColumns.RecordTable,
            TextColumns.RecordId,
            TextColumns.SourceField,
            TextColumns.ActorUserId,
            TextColumns.RecipientUserId,
            TextColumns.EventId,
            TextColumns.ShareStatus,
            TextColumns.InAppStatus,
            TextColumns.EmailStatus,
            TextColumns.TeamsStatus,
            TextColumns.DeliveryRequestedOn,
            TextColumns.Data,
        };

        private readonly StepCall _call;
        private readonly TextServices _services;
        private readonly DateTime _now;
        private readonly List<ChannelReport> _reports = new List<ChannelReport>();

        private MentionData _data;
        private MentionContext _mention;
        private long _begun;

        public MentionDelivery(StepCall call, TextServices services, DateTime now)
        {
            _call = call;
            _services = services;
            _now = now;
        }

        /// <summary>What became of the channels worked on so far, in their order.</summary>
        public IReadOnlyList<ChannelReport> Reports
        {
            get { return _reports; }
        }

        public void Run()
        {
            TextRow row = Find();
            if (row == null)
            {
                return;
            }

            List<string> pending = PendingOf(row);
            bool confirms = EmailIs(row, ChannelStatuses.Sending);
            if (pending.Count == 0 && !confirms)
            {
                return;
            }

            _begun = Elapsed();
            bool late = RequestedBefore(row, TextLimits.PendingDeliveryHours);
            if (confirms || late)
            {
                ClearUp(row, late);
            }
            else if (!EmailIs(row, ChannelStatuses.Delivered) && !EmailIs(row, ChannelStatuses.Failed))
            {
                DeliverAll(row, pending);
            }
        }

        private void DeliverAll(TextRow row, List<string> pending)
        {
            _data = DataWithout(pending, row);
            _mention = new MentionContext(_services, row);

            string refusal;
            Attempt common = Attempt.At(_mention.WhyNothingGoesOut, out refusal);
            _begun = Elapsed();
            var ends = new List<KeyValuePair<string, ChannelEnd>>();
            foreach (string channel in pending)
            {
                string current = channel;
                ChannelEnd end;
                Attempt work = Attempt.At(
                    () =>
                    {
                        if (common.Failed)
                        {
                            return ChannelEnd.Unexpected(current, common.Failure);
                        }

                        return refusal != null ? ChannelEnd.Because(current, refusal) : Deliver(current, row.Id);
                    },
                    out end);
                Note(ends, current, work.Failed ? ChannelEnd.Unexpected(current, work.Failure) : end);
            }

            Write(row.Id, Changes(ends, _data));
        }

        /// <summary>
        /// What is left of an earlier run: confirms its e-mail, and gives up what has been
        /// pending for too long. Neither asks for settings, record or person. A share on
        /// `granted` is not touched, because it can be there.
        /// </summary>
        private void ClearUp(TextRow row, bool late)
        {
            var ends = new List<KeyValuePair<string, ChannelEnd>>();
            foreach (string channel in DeliverySpecs.Order)
            {
                if (IsPending(row, channel))
                {
                    if (late)
                    {
                        Note(ends, channel, ChannelEnd.Because(channel, DeliverySpecs.TimedOut));
                    }
                }
                else if (IsEmail(channel) && EmailIs(row, ChannelStatuses.Sending))
                {
                    ChannelEnd end = new MentionEmail(_services.Delivery, row.Id)
                        .Confirm(late, RequestedBefore(row, TextLimits.EmailConfirmationHours));
                    if (end != null)
                    {
                        Note(ends, channel, end);
                    }
                }
            }

            // An e-mail that still waits is no outcome: then there is nothing to write.
            if (ends.Count == 0 || WriteIfUnchanged(row, ends))
            {
                return;
            }

            // The activity is gone by now, and nobody could find out again what became of
            // it. So this one outcome gets a second try, if it is still the one missing. An
            // e-mail that was only given up gets none: somebody may have begun to send it.
            // The trace says nothing the row does not say.
            ends.RemoveAll(end => !IsEmail(end.Key));
            _reports.RemoveAll(report => !IsEmail(report.Channel));
            TextRow now = ends.Count == 0 || !EmailIs(row, ChannelStatuses.Sending) ? null : Find();
            if (now == null || !EmailIs(now, ChannelStatuses.Sending) || !WriteIfUnchanged(now, ends))
            {
                _reports.Clear();
            }
        }

        /// <summary>Writes these ends if nobody has changed the row since it was read, and says whether it could.</summary>
        private bool WriteIfUnchanged(TextRow row, IReadOnlyList<KeyValuePair<string, ChannelEnd>> ends)
        {
            RowValues changes = Changes(ends, DataWithout(ends.Select(end => end.Key), row));
            MarkOwnWrites();
            return Attempt.WithoutConflict(() => _services.Rows.Update(row.Id, changes, row.VersionForWrite()));
        }

        /// <summary>
        /// The data of the row, without what is kept there of an earlier delivery on these
        /// channels. Their texts stay until there are new ones: they show what was to go out.
        /// </summary>
        private static MentionData DataWithout(IEnumerable<string> channels, TextRow row)
        {
            MentionData data = MentionData.Read(row.Values.Text(TextColumns.Data));
            foreach (string channel in channels)
            {
                data.SetDelivery(channel, MentionData.NotificationId, null);
            }

            return data;
        }

        /// <summary>The statuses of these channels, and the data with their ends in it. The rest of the data stays.</summary>
        private RowValues Changes(IEnumerable<KeyValuePair<string, ChannelEnd>> ends, MentionData data)
        {
            var changes = new RowValues();
            foreach (KeyValuePair<string, ChannelEnd> end in ends)
            {
                changes[StatusColumn(end.Key)] = end.Value.Status;
                data.End(end.Key, _now, end.Value.Code);
            }

            return changes.Set(TextColumns.Data, data.Write());
        }

        /// <summary>Whether the delivery was requested more than this many hours ago.</summary>
        private bool RequestedBefore(TextRow row, int hours)
        {
            DateTime? requested = row.Values.Time(TextColumns.DeliveryRequestedOn);
            return requested.HasValue && requested.Value < _now.AddHours(-hours);
        }

        /// <summary>The mention, if it is one the plug-in made. A planted row is no mention.</summary>
        private TextRow Find()
        {
            if (!_call.TargetId.HasValue)
            {
                return null;
            }

            IReadOnlyList<TextRow> found = _services.Rows.Query(new RowQuery
            {
                Id = _call.TargetId,
                GenuineFor = _services.SystemUserId,
                Kind = RowKinds.Mention,
                Most = 1,
                Columns = MentionColumns,
            });
            return found.Count == 0 || !found[0].IsGenuine(_services.SystemUserId) ? null : found[0];
        }

        private static List<string> PendingOf(TextRow row)
        {
            return DeliverySpecs.Order.Where(channel => IsPending(row, channel)).ToList();
        }

        private static bool IsPending(TextRow row, string channel)
        {
            int waits = string.Equals(channel, DeliverySpecs.Share, StringComparison.Ordinal)
                ? ShareStatuses.Pending
                : ChannelStatuses.Pending;
            return row.Values.Number(StatusColumn(channel)) == waits;
        }

        private static bool IsEmail(string channel)
        {
            return string.Equals(channel, DeliverySpecs.Email, StringComparison.Ordinal);
        }

        private static bool EmailIs(TextRow row, int status)
        {
            return row.Values.Number(TextColumns.EmailStatus) == status;
        }

        private ChannelEnd Deliver(string channel, Guid rowId)
        {
            if (!_mention.Settings.Flag("mentions." + channel + ".enabled"))
            {
                return ChannelEnd.Because(channel, DeliverySpecs.ChannelDisabled);
            }

            switch (channel)
            {
                case DeliverySpecs.Share:
                    return new MentionShare(
                        _mention,
                        () => Write(rowId, new RowValues().Set(TextColumns.ShareStatus, ShareStatuses.Granted))).Give();
                case DeliverySpecs.InApp:
                    return Notify();
                case DeliverySpecs.Email:
                    return new MentionEmail(_services.Delivery, rowId).Send(
                        _mention,
                        () => Write(rowId, new RowValues().Set(TextColumns.EmailStatus, ChannelStatuses.Sending)),
                        texts => Keep(DeliverySpecs.Email, texts));
                case DeliverySpecs.Teams:
                    return HandOverToTeams(rowId);
                default:
                    throw new InvalidOperationException("a channel of the contract nobody delivers on");
            }
        }

        private ChannelEnd Notify()
        {
            IReadOnlyList<KeyValuePair<string, string>> texts = _mention.TextsOf(DeliverySpecs.InApp);
            var message = new InAppMessage
            {
                RecipientId = _mention.RecipientId,
                Title = DeliveryTexts.Field(texts, "title"),
                Body = DeliveryTexts.Field(texts, "body"),
                TtlSeconds = _mention.Settings.Number(ExpiryDays) * SecondsPerDay,
                ActionText = _mention.ActionText,
                Link = _mention.InAppLink,
            };

            Keep(DeliverySpecs.InApp, texts);
            Guid? id;
            Attempt sent = Attempt.At(() => _services.Delivery.Notify(message), out id);
            if (sent.Failed)
            {
                return ChannelEnd.Because(DeliverySpecs.InApp, DeliverySpecs.NotificationFailed);
            }

            _data.SetDelivery(DeliverySpecs.InApp, MentionData.NotificationId, id.HasValue ? TextKeys.IdText(id.Value) : null);
            return ChannelEnd.With(ChannelStatuses.Delivered);
        }

        /// <summary>`delivered` means handed over: whether it arrived only the Teams solution knows (contract §10.4).</summary>
        private ChannelEnd HandOverToTeams(Guid mentionId)
        {
            if (!_services.Delivery.HasTable(DeliverySpecs.TeamsTable))
            {
                return ChannelEnd.Because(DeliverySpecs.Teams, DeliverySpecs.TeamsNotInstalled);
            }

            string link = _mention.AbsoluteLink();
            IReadOnlyList<KeyValuePair<string, string>> texts = _mention.TextsOf(DeliverySpecs.Teams);
            var columns = new List<KeyValuePair<string, string>>();
            foreach (KeyValuePair<string, string> column in DeliverySpecs.TeamsColumns)
            {
                columns.Add(new KeyValuePair<string, string>(column.Key, TeamsValue(column.Value, mentionId, texts, link)));
            }

            Keep(DeliverySpecs.Teams, texts);
            return Attempt.At(() => _services.Delivery.CreateRow(DeliverySpecs.TeamsTable, columns)).Failed
                ? ChannelEnd.Because(DeliverySpecs.Teams, DeliverySpecs.HandoverFailed)
                : ChannelEnd.With(ChannelStatuses.Delivered);
        }

        private string TeamsValue(string holds, Guid mentionId, IReadOnlyList<KeyValuePair<string, string>> texts, string link)
        {
            switch (holds)
            {
                case "eventId":
                    return _mention.EventId;
                case "mentionId":
                    return TextKeys.IdText(mentionId);
                case "recipientUserId":
                    return TextKeys.IdText(_mention.RecipientId);
                case "link":
                    return link;
                default:
                    return DeliveryTexts.Field(texts, holds);
            }
        }

        /// <summary>Texts are kept as soon as a handover is tried, and stay if it fails: they show what was to go out.</summary>
        private void Keep(string channel, IReadOnlyList<KeyValuePair<string, string>> texts)
        {
            foreach (KeyValuePair<string, string> text in texts)
            {
                _data.SetText(channel, text.Key, text.Value);
            }
        }

        /// <summary>Takes down the end of a channel, for the last write and for the trace.</summary>
        private void Note(List<KeyValuePair<string, ChannelEnd>> ends, string channel, ChannelEnd end)
        {
            ends.Add(new KeyValuePair<string, ChannelEnd>(channel, end));
            long now = Elapsed();
            _reports.Add(new ChannelReport(channel, end.Code, end.Cause, now - _begun));
            _begun = now;
        }

        /// <summary>For the trace alone: nothing is decided by it.</summary>
        private long Elapsed()
        {
            return _call.ElapsedMilliseconds == null ? 0 : _call.ElapsedMilliseconds();
        }

        /// <summary>
        /// A write of the run that delivers. It does not look at the row version: only this
        /// run knows what it has sent, so whoever changed the row meanwhile does not stop it.
        /// </summary>
        private void Write(Guid rowId, RowValues changes)
        {
            MarkOwnWrites();
            _services.Rows.UpdateLocking(rowId, changes);
        }

        private void MarkOwnWrites()
        {
            if (_call.MarkOwnWrites != null)
            {
                _call.MarkOwnWrites();
            }
        }

        private static string StatusColumn(string channel)
        {
            foreach (KeyValuePair<string, string> column in DeliverySpecs.StatusColumns)
            {
                if (string.Equals(column.Key, channel, StringComparison.Ordinal))
                {
                    return column.Value;
                }
            }

            throw new ArgumentException("not a channel of the contract", nameof(channel));
        }
    }
}
