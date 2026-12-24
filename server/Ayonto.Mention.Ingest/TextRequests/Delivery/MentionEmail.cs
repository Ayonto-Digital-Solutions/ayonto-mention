using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The e-mail of a mention: one run hands it over, a later one confirms it and removes
    /// the activity (contract §10.2, channel `email` and "Eine E-Mail bestätigen").
    ///
    /// **As soon as there can be an activity, the row says `sending`.** The activity has the
    /// id of the row, so whichever run comes next finds it without anybody having written
    /// its id down. While the row says `pending` there is none.
    ///
    /// **Only a refusal means that nothing happened.** A call without an answer may have
    /// worked or may still work, so nothing is deleted after it: the e-mail can be under way.
    /// </summary>
    internal sealed class MentionEmail
    {
        private const string SenderQueue = "mentions.email.senderQueueId";

        /// <summary>
        /// `statuscode` of an e-mail (contract §10.2, `emailConfirmation.activityStatus`):
        /// completed and sent, cancelled and failed, and the draft. With every other one it
        /// is still on its way.
        /// </summary>
        private static readonly int[] Sent = { 2, 3 };
        private static readonly int[] NotSent = { 5, 8 };
        private const int Draft = 1;

        private readonly IDeliveryPlatform _platform;
        private readonly Guid _activityId;

        /// <summary>`mentionId` is the id of the row, and with it the one of the activity.</summary>
        public MentionEmail(IDeliveryPlatform platform, Guid mentionId)
        {
            _platform = platform;
            _activityId = mentionId;
        }

        /// <summary>
        /// Whether this run has deleted the activity while it confirmed the e-mail. Then only
        /// this run knows what became of it.
        /// </summary>
        public bool HasDeleted { get; private set; }

        /// <summary>
        /// Creates the e-mail and has it sent. `writeSending` puts the status into the row;
        /// `keep` is given the texts as soon as the handover is tried.
        /// </summary>
        public ChannelEnd Send(
            MentionContext mention,
            Action writeSending,
            Action<IReadOnlyList<KeyValuePair<string, string>>> keep)
        {
            Guid queue;
            if (!TextKeys.TryReadId(mention.Settings.Text(SenderQueue), out queue) || !_platform.HasQueue(queue))
            {
                return Failed(DeliverySpecs.SenderMissing);
            }

            if (string.IsNullOrWhiteSpace(_platform.AddressOf(mention.RecipientId)))
            {
                return Failed(DeliverySpecs.AddressMissing);
            }

            string link = mention.AbsoluteLink();
            IReadOnlyList<KeyValuePair<string, string>> texts = mention.TextsOf(DeliverySpecs.Email);
            var message = new EmailMessage
            {
                Id = _activityId,
                QueueId = queue,
                RecipientId = mention.RecipientId,
                Subject = DeliveryTexts.Field(texts, "subject"),
                Html = DeliveryLinks.Html(DeliveryTexts.Field(texts, "body"), DeliveryTexts.Field(texts, "linkText"), link),
            };

            if (Attempt.At(writeSending).Failed)
            {
                return Failed(DeliverySpecs.SendFailed);
            }

            keep(texts);
            Attempt created = Attempt.At(() => _platform.CreateEmail(message));
            if (created.Failed)
            {
                return created.Refused ? Failed(DeliverySpecs.SendFailed) : OnItsWay();
            }

            Attempt sent = Attempt.At(() => _platform.SendEmail(_activityId));
            if (!sent.Refused || Attempt.At(() => _platform.DeleteEmail(_activityId)).Failed)
            {
                return OnItsWay();
            }

            return Failed(DeliverySpecs.SendFailed);
        }

        /// <summary>
        /// Looks what has become of the e-mail an earlier run handed over. Null: it is still
        /// on its way, or nobody can tell, and the next clean-up has the step look again.
        ///
        /// No activity, or one that is still a draft, can mean that the run which hands it
        /// over is just at work. Only once the request is `late` nobody can be any more.
        ///
        /// `atLast` ends the waiting in any case: the activity is deleted whatever its state,
        /// and what cannot be deleted stays behind. Nothing is ever sent here.
        /// </summary>
        public ChannelEnd Confirm(bool late, bool atLast)
        {
            int? status;
            Attempt asked = Attempt.At(() => _platform.EmailStatus(_activityId), out status);
            if (!asked.Failed && !status.HasValue)
            {
                return late ? Failed(DeliverySpecs.ActivityGone) : null;
            }

            bool sent = status.HasValue && Array.IndexOf(Sent, status.Value) >= 0;
            bool decided = sent
                || (status.HasValue && Array.IndexOf(NotSent, status.Value) >= 0)
                || (status == Draft && late);
            if (!decided && !atLast)
            {
                return null;
            }

            HasDeleted = !Attempt.At(() => _platform.DeleteEmail(_activityId)).Failed;
            if (!HasDeleted && !atLast)
            {
                return null;
            }

            if (asked.Failed)
            {
                return ChannelEnd.Unexpected(DeliverySpecs.Email, asked.Failure);
            }

            return sent ? ChannelEnd.With(ChannelStatuses.Delivered) : Failed(DeliverySpecs.NotSent);
        }

        private static ChannelEnd OnItsWay()
        {
            return ChannelEnd.With(ChannelStatuses.Sending);
        }

        private static ChannelEnd Failed(string code)
        {
            return ChannelEnd.Because(DeliverySpecs.Email, code);
        }
    }
}
