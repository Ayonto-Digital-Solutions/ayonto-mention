namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>`shares.revoke` (contract §6.8.12): takes back the read access mentions gave.</summary>
    internal static class SharesRevoke
    {
        public static RequestOutcome Run(RequestContext request)
        {
            return RequestOutcome.Rejected(TextErrors.NotAvailable);
        }
    }
}
