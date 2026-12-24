using System;
using System.Collections.Generic;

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
    /// **A run that finds the e-mail on `sending` delivers nothing.** The run before it broke
    /// off or is still at work, and a message could go out twice. It confirms the e-mail and
    /// gives up what has been waiting for too long; all else waits for that time to come.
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
        private readonly RowValues _changes = new RowValues();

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
            bool confirms = row.Values.Number(TextColumns.EmailStatus) == ChannelStatuses.Sending;
            if (pending.Count == 0 && !confirms)
            {
                return;
            }

            _data = MentionData.Read(row.Values.Text(TextColumns.Data));
            bool late = RequestedBefore(row, TextLimits.PendingDeliveryHours);
            if (confirms || late)
            {
                Finish(row, confirms, late);
            }
            else
            {
                DeliverAll(row, pending);
            }

            // An e-mail that still waits is no outcome: then there is nothing to write.
            if (_changes.Count > 0)
            {
                _changes[TextColumns.Data] = _data.Write();
                Write(row.Id, _changes);
            }
        }

        private void DeliverAll(TextRow row, List<string> pending)
        {
            _mention = new MentionContext(_services, row);

            string refusal;
            Attempt common = Attempt.At(_mention.WhyNothingGoesOut, out refusal);
            _begun = Elapsed();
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
                Note(current, work.Failed ? ChannelEnd.Unexpected(current, work.Failure) : end);
            }
        }

        /// <summary>
        /// What is left of an earlier run: confirms its e-mail, and gives up what has been
        /// pending for too long. Neither asks for settings, record or person. A share on
        /// `granted` is not touched, because it can be there.
        /// </summary>
        private void Finish(TextRow row, bool confirms, bool late)
        {
            List<string> pending = PendingOf(row);
            _begun = Elapsed();
            foreach (string channel in DeliverySpecs.Order)
            {
                if (confirms && string.Equals(channel, DeliverySpecs.Email, StringComparison.Ordinal))
                {
                    ChannelEnd end = new MentionEmail(_services.Delivery, row.Id)
                        .Confirm(RequestedBefore(row, TextLimits.EmailConfirmationHours));
                    if (end != null)
                    {
                        Note(channel, end);
                    }
                }
                else if (late && pending.Contains(channel))
                {
                    Note(channel, ChannelEnd.Because(channel, DeliverySpecs.TimedOut));
                }
            }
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
            var pending = new List<string>();
            foreach (string channel in DeliverySpecs.Order)
            {
                int waits = string.Equals(channel, DeliverySpecs.Share, StringComparison.Ordinal)
                    ? ShareStatuses.Pending
                    : ChannelStatuses.Pending;
                if (row.Values.Number(StatusColumn(channel)) == waits)
                {
                    pending.Add(channel);
                }
            }

            return pending;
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

        /// <summary>Enters the end of a channel into the last write and into the trace.</summary>
        private void Note(string channel, ChannelEnd end)
        {
            _changes[StatusColumn(channel)] = end.Status;
            _data.End(channel, _now, end.Code);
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
        /// A write of the step to its mention. It does not look at the row version: only the
        /// step knows what it has sent, so whoever changed the row meanwhile does not stop it.
        /// </summary>
        private void Write(Guid rowId, RowValues changes)
        {
            if (_call.MarkOwnWrites != null)
            {
                _call.MarkOwnWrites();
            }

            _services.Rows.UpdateLocking(rowId, changes);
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
