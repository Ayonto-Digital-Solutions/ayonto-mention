using System;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// Read access for somebody a mention names (contract §10.2, channel `share`).
    ///
    /// **A share of the tool without `granted` in its row must not remain, wherever the
    /// step stops.** Nobody would find it again to take it back. So the row says `granted`
    /// first, and it says something else only where it is certain that nothing is shared.
    /// An error does not make that certain: a call can fail and have worked.
    ///
    /// **What was there before is not touched.** If the person has a share of any kind at
    /// the record, nothing is given; and what is taken back is read access that stands
    /// alone, because more than that somebody else has given too.
    /// </summary>
    internal sealed class MentionShare
    {
        private readonly MentionContext _mention;
        private readonly Action _writeGranted;

        public MentionShare(MentionContext mention, Action writeGranted)
        {
            _mention = mention;
            _writeGranted = writeGranted;
        }

        public ChannelEnd Give()
        {
            // An error in one of the first two questions is unexpected and ends the channel
            // as such: nothing has been given yet.
            if (_mention.AskWhetherRecipientReads())
            {
                return ChannelEnd.With(ShareStatuses.Existing);
            }

            if (!_mention.AskWhetherActorShares())
            {
                return ChannelEnd.With(ShareStatuses.Denied);
            }

            OwnShare before;
            if (Attempt.At(_mention.AskForOwnShare, out before).Failed)
            {
                return ChannelEnd.Because(DeliverySpecs.Share, DeliverySpecs.ShareFailed);
            }

            if (IsShared(before))
            {
                return ChannelEnd.With(ShareStatuses.Existing);
            }

            if (Attempt.At(_writeGranted).Failed)
            {
                return ChannelEnd.Because(DeliverySpecs.Share, DeliverySpecs.ShareFailed);
            }

            if (Attempt.At(_mention.GrantRead).Failed)
            {
                return TakeBack(DeliverySpecs.ShareFailed);
            }

            bool reads;
            if (Attempt.At(_mention.AskWhetherRecipientReads, out reads).Failed || reads)
            {
                return ChannelEnd.With(ShareStatuses.Granted);
            }

            return TakeBack(DeliverySpecs.ShareIneffective);
        }

        /// <summary>
        /// Makes sure nothing of the tool is shared, and only then lets the share end with
        /// this code. Wherever that is not certain the row keeps `granted`, so that
        /// `shares.revoke` finds it.
        /// </summary>
        private ChannelEnd TakeBack(string code)
        {
            OwnShare now;
            if (Attempt.At(_mention.AskForOwnShare, out now).Failed)
            {
                return ChannelEnd.With(ShareStatuses.Granted);
            }

            if (IsShared(now) && (now.More || Attempt.At(_mention.Revoke).Failed))
            {
                return ChannelEnd.With(ShareStatuses.Granted);
            }

            return ChannelEnd.Because(DeliverySpecs.Share, code);
        }

        private static bool IsShared(OwnShare share)
        {
            return share.Read || share.More;
        }
    }
}
