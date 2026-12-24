using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// `shares.revoke` (contract §6.8.12): takes back the read access mentions gave, over all
    /// tables and columns, whether they are taken in or not.
    ///
    /// It runs inside the transaction of its request, so nothing in it waits for an error to
    /// learn something: a service call that fails rolls back the whole call, and the next one
    /// would fail at the same row. That is why table, record and person are asked for with
    /// queries before anything is said about their share.
    /// </summary>
    internal static class SharesRevoke
    {
        private static readonly string[] Columns =
        {
            TextColumns.Key,
            TextColumns.RecordTable,
            TextColumns.RecordId,
            TextColumns.SourceField,
            TextColumns.RecipientUserId,
        };

        public static RequestOutcome Run(RequestContext request)
        {
            if (!FieldChecks.IsAdmin(request))
            {
                return RequestOutcome.Rejected(TextErrors.AdminRequired);
            }

            SearchSpec search = SearchSpecs.GrantedShares;
            IReadOnlyList<TextRow> found = request.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(search.Prefix),
                GenuineFor = request.Rows.SystemUserId,
                ShareStatus = ShareStatuses.Granted,
                Order = RowOrder.KeyAscending,
                Most = search.Most,
                Columns = Columns,
            });

            var tables = new Dictionary<string, DeliveryTable>(StringComparer.Ordinal);
            int revoked = 0;
            int kept = 0;
            foreach (TextRow mention in InOrder(found, search.Prefix, request.Rows.SystemUserId))
            {
                bool stays = Settle(request.Services.Delivery, mention, tables);
                if (stays)
                {
                    kept++;
                }
                else
                {
                    revoked++;
                }

                request.Rows.Write(mention, RowKinds.Mention, mention.Key, new RowValues()
                    .Set(TextColumns.ShareStatus, stays ? ShareStatuses.Existing : ShareStatuses.Revoked));
            }

            return RequestOutcome.Done(new JsonText().BeginObject()
                .Member("state", found.Count < search.Most ? "done" : "running")
                .Member("revoked", revoked)
                .Member("kept", kept)
                .EndObject()
                .ToString());
        }

        /// <summary>Whether the share stays because somebody has extended it. Otherwise there is none afterwards.</summary>
        private static bool Settle(IDeliveryPlatform platform, TextRow mention, Dictionary<string, DeliveryTable> tables)
        {
            Guid recordId;
            Guid personId;
            if (!TextKeys.TryReadId(mention.Values.Text(TextColumns.RecordId), out recordId)
                || !TextKeys.TryReadId(mention.Values.Text(TextColumns.RecipientUserId), out personId))
            {
                return false;
            }

            DeliveryTable table = Table(platform, mention, tables);
            if (table == null
                || !RecordShares.ArePossible(table)
                || platform.FindRecord(table, recordId, null) == null
                || platform.FindPerson(personId) == null)
            {
                return false;
            }

            OwnShare share = platform.ShareWith(personId, table, recordId);
            if (RecordShares.IsReadAlone(share))
            {
                platform.Revoke(personId, table, recordId);
                return false;
            }

            return RecordShares.IsThere(share);
        }

        /// <summary>The metadata of a table, asked for once in a call. Null: there is no such table any more.</summary>
        private static DeliveryTable Table(IDeliveryPlatform platform, TextRow mention, Dictionary<string, DeliveryTable> tables)
        {
            string name = mention.Values.Text(TextColumns.RecordTable);
            if (string.IsNullOrEmpty(name))
            {
                return null;
            }

            DeliveryTable table;
            if (!tables.TryGetValue(name, out table))
            {
                table = platform.FindTable(name, mention.Values.Text(TextColumns.SourceField));
                tables[name] = table;
            }

            return table;
        }

        /// <summary>
        /// The search says which mentions come first, but in the order of the database, and it
        /// compares keys without regard to case. Both are put right here: written ascending by
        /// key as everywhere else, and only keys that really begin like a mention.
        /// </summary>
        private static IEnumerable<TextRow> InOrder(IReadOnlyList<TextRow> found, string prefix, Guid systemUserId)
        {
            var mentions = new List<TextRow>();
            foreach (TextRow row in found)
            {
                if (row.IsGenuine(systemUserId) && TextKeys.BeginsWith(row.Key, prefix))
                {
                    mentions.Add(row);
                }
            }

            mentions.Sort((left, right) => string.CompareOrdinal(left.Key, right.Key));
            return mentions;
        }
    }
}
