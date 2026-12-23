using System;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Query;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// The metadata, asked as SYSTEM with a query that filters on table and column name.
    /// A table or column that does not exist is an empty answer, not a fault: nothing
    /// here waits for an error to learn something (contract §6.5).
    /// </summary>
    internal sealed class PlatformMetadata : IHostMetadataSource
    {
        private const string LogicalName = "LogicalName";
        private const string RichText = "RichText";
        private const string StandardTable = "Standard";
        private const string ActivityTable = "Activity";
        private const string VirtualTable = "Virtual";
        private const string ElasticTable = "Elastic";

        private static readonly string[] AuditColumns = { "createdby", "createdon", "modifiedby", "modifiedon" };

        private readonly IOrganizationService _system;

        public PlatformMetadata(IOrganizationService system)
        {
            _system = system;
        }

        public HostColumn Find(string table, string column)
        {
            var names = new string[AuditColumns.Length + 1];
            names[0] = column;
            AuditColumns.CopyTo(names, 1);

            var attributes = new MetadataFilterExpression(LogicalOperator.And);
            attributes.Conditions.Add(new MetadataConditionExpression(LogicalName, MetadataConditionOperator.In, names));

            var query = new EntityQueryExpression
            {
                Criteria = TableNamed(table),
                Properties = new MetadataPropertiesExpression(
                    LogicalName,
                    "TableType",
                    "DataProviderId",
                    "OwnershipType",
                    "PrimaryIdAttribute",
                    "Privileges",
                    "Attributes"),
                AttributeQuery = new AttributeQueryExpression
                {
                    Criteria = attributes,
                    Properties = new MetadataPropertiesExpression { AllProperties = true },
                },
            };

            EntityMetadata found = Ask(query, table);
            if (found == null || found.Attributes == null)
            {
                return null;
            }

            AttributeMetadata host = null;
            int audit = 0;
            foreach (AttributeMetadata attribute in found.Attributes)
            {
                if (string.Equals(attribute.LogicalName, column, StringComparison.Ordinal))
                {
                    host = attribute;
                }

                audit += Array.IndexOf(AuditColumns, attribute.LogicalName) >= 0 ? 1 : 0;
            }

            if (host == null)
            {
                return null;
            }

            var result = new HostColumn
            {
                Table = table,
                Column = column,
                TableKind = KindOf(found),
                HasAuditColumns = audit == AuditColumns.Length,
                OrganizationOwned = found.OwnershipType == OwnershipTypes.OrganizationOwned,
                PrimaryIdColumn = found.PrimaryIdAttribute,
                ColumnKind = KindOf(host),
                RichText = IsRichText(host),
                Secured = host.IsSecured == true,
            };
            if (found.Privileges != null)
            {
                foreach (SecurityPrivilegeMetadata privilege in found.Privileges)
                {
                    switch (privilege.PrivilegeType)
                    {
                        case PrivilegeType.Read:
                            result.ReadPrivilege = privilege.Name;
                            break;
                        case PrivilegeType.Write:
                            result.WritePrivilege = privilege.Name;
                            break;
                        case PrivilegeType.Create:
                            result.CreatePrivilege = privilege.Name;
                            break;
                    }
                }
            }

            return result;
        }

        public bool KeyIndexActive()
        {
            var keys = new MetadataFilterExpression(LogicalOperator.And);
            keys.Conditions.Add(new MetadataConditionExpression(
                LogicalName,
                MetadataConditionOperator.Equals,
                TextColumns.AlternateKey));

            var query = new EntityQueryExpression
            {
                Criteria = TableNamed(TextColumns.Table),
                Properties = new MetadataPropertiesExpression(LogicalName, "Keys"),
                KeyQuery = new EntityKeyQueryExpression
                {
                    Criteria = keys,
                    Properties = new MetadataPropertiesExpression(LogicalName, "EntityKeyIndexStatus"),
                },
            };

            EntityMetadata found = Ask(query, TextColumns.Table);
            if (found == null || found.Keys == null)
            {
                return false;
            }

            foreach (EntityKeyMetadata key in found.Keys)
            {
                if (string.Equals(key.LogicalName, TextColumns.AlternateKey, StringComparison.Ordinal))
                {
                    return key.EntityKeyIndexStatus == EntityKeyIndexStatus.Active;
                }
            }

            return false;
        }

        private static MetadataFilterExpression TableNamed(string table)
        {
            var filter = new MetadataFilterExpression(LogicalOperator.And);
            filter.Conditions.Add(new MetadataConditionExpression(LogicalName, MetadataConditionOperator.Equals, table));
            return filter;
        }

        private EntityMetadata Ask(EntityQueryExpression query, string table)
        {
            var response = (RetrieveMetadataChangesResponse)_system.Execute(
                new RetrieveMetadataChangesRequest { Query = query });
            if (response.EntityMetadata == null)
            {
                return null;
            }

            foreach (EntityMetadata entity in response.EntityMetadata)
            {
                if (string.Equals(entity.LogicalName, table, StringComparison.Ordinal))
                {
                    return entity;
                }
            }

            return null;
        }

        /// <summary>
        /// Only what says of itself that it is a standard or an activity table counts as
        /// one. A table with a data provider is virtual whatever else it says.
        /// </summary>
        private static HostTableKind KindOf(EntityMetadata table)
        {
            if (table.DataProviderId.HasValue || string.Equals(table.TableType, VirtualTable, StringComparison.Ordinal))
            {
                return HostTableKind.Virtual;
            }

            if (string.Equals(table.TableType, ElasticTable, StringComparison.Ordinal))
            {
                return HostTableKind.Elastic;
            }

            return string.Equals(table.TableType, StandardTable, StringComparison.Ordinal)
                || string.Equals(table.TableType, ActivityTable, StringComparison.Ordinal)
                ? HostTableKind.Standard
                : HostTableKind.Other;
        }

        /// <summary>
        /// A text column is one that stores a text of its own. The name that belongs to a
        /// lookup or a choice is a text too, but it is no column anybody writes.
        /// </summary>
        private static HostColumnKind KindOf(AttributeMetadata column)
        {
            if (!string.IsNullOrEmpty(column.AttributeOf) || column.IsValidForRead == false)
            {
                return HostColumnKind.Other;
            }

            if (column is StringAttributeMetadata)
            {
                return HostColumnKind.SingleLineText;
            }

            return column is MemoAttributeMetadata ? HostColumnKind.MultiLineText : HostColumnKind.Other;
        }

        private static bool IsRichText(AttributeMetadata column)
        {
            var single = column as StringAttributeMetadata;
            if (single != null)
            {
                return (single.FormatName != null && IsRichText(single.FormatName.Value))
                    || (single.Format.HasValue && IsRichText(single.Format.Value.ToString()));
            }

            var multi = column as MemoAttributeMetadata;
            return multi != null
                && ((multi.FormatName != null && IsRichText(multi.FormatName.Value))
                    || (multi.Format.HasValue && IsRichText(multi.Format.Value.ToString())));
        }

        private static bool IsRichText(string format)
        {
            return string.Equals(format, RichText, StringComparison.OrdinalIgnoreCase);
        }
    }
}
