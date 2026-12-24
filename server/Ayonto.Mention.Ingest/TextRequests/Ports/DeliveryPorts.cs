namespace Ayonto.Mention.Ingest.TextRequests
{
    // What the delivery of a mention needs from the platform beyond the four accesses
    // every request has: shares, notifications, e-mail activities, names and links. As in
    // TextPorts.cs, everything that decides anything lies on this side of the interface.

    /// <summary>
    /// The accesses of the delivery (contract §10.2 to §10.4), of `shares.revoke` (§6.8.12)
    /// and of the clean-up where it looks after e-mails that were handed over (§8.1).
    /// </summary>
    public interface IDeliveryPlatform
    {
    }
}
