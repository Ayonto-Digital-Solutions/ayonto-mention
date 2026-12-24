using System;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// What a share says, in one place for the step that gives it and for the request that
    /// takes it back (contract §10.2 `run.takesBack`, §6.8.12): read access that stands
    /// alone can be the tool's. Everything beyond that somebody has given by hand.
    /// </summary>
    internal static class RecordShares
    {
        private const string OrganizationOwnership = "OrganizationOwned";

        /// <summary>In a table of the organization no row has an owner, and nothing of it can be shared.</summary>
        public static bool ArePossible(DeliveryTable table)
        {
            return !string.Equals(table.Ownership, OrganizationOwnership, StringComparison.Ordinal);
        }

        public static bool IsThere(OwnShare share)
        {
            return share.Read || share.More;
        }

        public static bool IsReadAlone(OwnShare share)
        {
            return share.Read && !share.More;
        }
    }
}
