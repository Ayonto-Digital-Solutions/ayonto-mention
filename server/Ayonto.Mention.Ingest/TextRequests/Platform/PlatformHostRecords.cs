using System;
using System.Collections.Generic;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// Host records, read by a query on the primary key: with the identity of the user
    /// whose view counts, or as SYSTEM where the plug-in acts without a caller. A record
    /// the user may not read is simply not delivered.
    /// </summary>
    internal sealed class PlatformHostRecords : IHostRecords
    {
        private const string CreatedBy = "createdby";
        private const string CreatedOn = "createdon";
        private const string ModifiedBy = "modifiedby";
        private const string ModifiedOn = "modifiedon";

        private readonly IOrganizationServiceFactory _factory;
        private readonly IOrganizationService _system;
        private readonly Dictionary<Guid, IOrganizationService> _asUser = new Dictionary<Guid, IOrganizationService>();

        public PlatformHostRecords(IOrganizationServiceFactory factory, IOrganizationService system)
        {
            _factory = factory;
            _system = system;
        }

        public HostRecord Find(HostColumn column, string recordId, Guid? asUser)
        {
            Guid id;
            if (column == null || !Guid.TryParse(recordId, out id))
            {
                return null;
            }

            var query = new QueryExpression(column.Table)
            {
                ColumnSet = new ColumnSet(column.Column, CreatedBy, CreatedOn, ModifiedBy, ModifiedOn),
                TopCount = 1,
            };
            query.Criteria.AddCondition(column.PrimaryIdColumn, ConditionOperator.Equal, id);

            DataCollection<Entity> found = ServiceFor(asUser).RetrieveMultiple(query).Entities;
            if (found.Count == 0)
            {
                return null;
            }

            Entity record = found[0];
            EntityReference createdBy = record.GetAttributeValue<EntityReference>(CreatedBy);
            EntityReference modifiedBy = record.GetAttributeValue<EntityReference>(ModifiedBy);
            return new HostRecord(
                record.GetAttributeValue<string>(column.Column),
                createdBy == null ? Guid.Empty : createdBy.Id,
                record.GetAttributeValue<DateTime>(CreatedOn).ToUniversalTime(),
                modifiedBy == null ? Guid.Empty : modifiedBy.Id,
                record.GetAttributeValue<DateTime>(ModifiedOn).ToUniversalTime());
        }

        private IOrganizationService ServiceFor(Guid? user)
        {
            if (!user.HasValue)
            {
                return _system;
            }

            IOrganizationService service;
            if (!_asUser.TryGetValue(user.Value, out service))
            {
                service = _factory.CreateOrganizationService(user.Value);
                _asUser[user.Value] = service;
            }

            return service;
        }
    }
}
