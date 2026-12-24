namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>What has become of an e-mail that was handed over (contract §10.2, `emailConfirmation`).</summary>
    internal enum SentMail
    {
        /// <summary>Still on its way: the mention stays as it is.</summary>
        Waiting,
        Sent,
        NotSent,
        Gone,
    }

    /// <summary>
    /// The part of the clean-up that looks after e-mails that were handed over (contract
    /// §8.1). The phase `mention` asks <see cref="Find"/> for every mention whose
    /// `ayonto_emailstatus` is `sending`, and <see cref="Settle"/> only if there is
    /// something to write and its share of changes is not used up.
    /// </summary>
    internal static class SentMails
    {
        /// <summary>Asks for the activity `data` names: a query as SYSTEM, never a retrieve. Changes nothing.</summary>
        public static SentMail Find(RequestContext request, MentionData data)
        {
            return SentMail.Waiting;
        }

        /// <summary>
        /// Enters the outcome into what the clean-up is about to write: the status into
        /// `changes`, code, time and the missing `activityId` into `data`. Deletes the
        /// activity. The row itself the clean-up writes, once, right after this.
        /// </summary>
        public static void Settle(RequestContext request, SentMail found, MentionData data, RowValues changes)
        {
        }
    }
}
