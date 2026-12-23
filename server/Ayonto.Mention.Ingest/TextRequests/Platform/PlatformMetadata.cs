using System;
using System.Collections.Generic;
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
    ///
    /// What the answer means is not decided here. This class copies the platform's words
    /// into <see cref="HostColumnFacts"/>, and <see cref="HostColumn.From"/> reads them.
    /// </summary>
    internal sealed class PlatformMetadata : IHostMetadataSource
    {
        private const string LogicalName = "LogicalName";

        private readonly IOrganizationService _system;

        public PlatformMetadata(IOrganizationService system)
        {
            _system = system;
        }

        public HostColumnFacts Find(string table, string column)
        {
            var names = new List<string> { column };
            names.AddRange(HostColumn.AuditColumns);

            var attributes = new MetadataFilterExpression(LogicalOperator.And);
            attributes.Conditions.Add(new MetadataConditionExpression(
                LogicalName,
                MetadataConditionOperator.In,
                names.ToArray()));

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
            if (found == null)
            {
                return null;
            }

            var columns = new List<string>();
            var facts = new HostColumnFacts
            {
                Table = table,
                Column = column,
                TableType = found.TableType,
                HasDataProvider = found.DataProviderId.HasValue,
                Ownership = found.OwnershipType.HasValue ? found.OwnershipType.Value.ToString() : null,
                PrimaryIdColumn = found.PrimaryIdAttribute,
                ColumnsFound = columns,
            };

            foreach (AttributeMetadata attribute in found.Attributes ?? new AttributeMetadata[0])
            {
                columns.Add(attribute.LogicalName);
                if (!string.Equals(attribute.LogicalName, column, StringComparison.Ordinal))
                {
                    continue;
                }

                facts.ColumnType = attribute.AttributeType.HasValue ? attribute.AttributeType.Value.ToString() : null;
                facts.ColumnOf = attribute.AttributeOf;
                facts.ValidForRead = attribute.IsValidForRead;
                facts.Secured = attribute.IsSecured;

                var single = attribute as StringAttributeMetadata;
                if (single != null)
                {
                    facts.Format = single.Format.HasValue ? single.Format.Value.ToString() : null;
                    facts.FormatName = single.FormatName == null ? null : single.FormatName.Value;
                }

                var multi = attribute as MemoAttributeMetadata;
                if (multi != null)
                {
                    facts.Format = multi.Format.HasValue ? multi.Format.Value.ToString() : null;
                    facts.FormatName = multi.FormatName == null ? null : multi.FormatName.Value;
                }
            }

            foreach (SecurityPrivilegeMetadata privilege in found.Privileges ?? new SecurityPrivilegeMetadata[0])
            {
                switch (privilege.PrivilegeType)
                {
                    case PrivilegeType.Read:
                        facts.ReadPrivilege = privilege.Name;
                        break;
                    case PrivilegeType.Write:
                        facts.WritePrivilege = privilege.Name;
                        break;
                    case PrivilegeType.Create:
                        facts.CreatePrivilege = privilege.Name;
                        break;
                }
            }

            return facts;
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
    }
}
