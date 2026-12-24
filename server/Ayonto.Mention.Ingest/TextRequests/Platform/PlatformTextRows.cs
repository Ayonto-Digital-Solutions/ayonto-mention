using System;
using System.Collections.Generic;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// The rows of the tool table through the SYSTEM access.
    ///
    /// Reads are queries, never retrieves: a retrieve of a row that is not there fails,
    /// and a failed call inside the transaction ends the request (contract §6.5). A write
    /// that meets another request at the same row is reported as the one expected
    /// conflict; every other fault passes through unchanged. Which error code is that
    /// conflict for which write is not decided here but in <see cref="RowConflicts"/>.
    /// </summary>
    internal sealed class PlatformTextRows : ITextRows
    {
        private const string CreatedBy = "createdby";
        private const string CreatedOn = "createdon";
        private const string VersionNumber = "versionnumber";

        private readonly IOrganizationService _system;

        public PlatformTextRows(IOrganizationService system)
        {
            _system = system;
        }

        public IReadOnlyList<TextRow> Query(RowQuery query)
        {
            var columns = new ColumnSet(TextColumns.Owner, CreatedBy, CreatedOn, VersionNumber);
            if (query.Columns != null)
            {
                foreach (string column in query.Columns)
                {
                    if (!columns.Columns.Contains(column))
                    {
                        columns.AddColumn(column);
                    }
                }
            }

            var expression = new QueryExpression(TextColumns.Table) { ColumnSet = columns, TopCount = query.Most };
            FilterExpression where = expression.Criteria;
            if (query.Id.HasValue)
            {
                where.AddCondition(TextColumns.PrimaryId, ConditionOperator.Equal, query.Id.Value);
            }

            if (query.Key != null)
            {
                where.AddCondition(TextColumns.Key, ConditionOperator.Equal, query.Key);
            }

            if (query.KeyPattern != null)
            {
                where.AddCondition(TextColumns.Key, ConditionOperator.Like, query.KeyPattern);
            }

            if (query.KeyAfter != null)
            {
                where.AddCondition(TextColumns.Key, ConditionOperator.GreaterThan, query.KeyAfter);
            }

            if (query.OwnerId.HasValue)
            {
                where.AddCondition(TextColumns.Owner, ConditionOperator.Equal, query.OwnerId.Value);
            }

            if (query.GenuineFor.HasValue)
            {
                where.AddCondition(TextColumns.Owner, ConditionOperator.Equal, query.GenuineFor.Value);
                where.AddCondition(CreatedBy, ConditionOperator.Equal, query.GenuineFor.Value);
            }

            if (query.Kind.HasValue)
            {
                where.AddCondition(TextColumns.Kind, ConditionOperator.Equal, query.Kind.Value);
            }

            if (query.PlainHash != null)
            {
                where.AddCondition(TextColumns.PlainHash, ConditionOperator.Equal, query.PlainHash);
            }

            if (query.SourceField != null)
            {
                where.AddCondition(TextColumns.SourceField, ConditionOperator.Equal, query.SourceField);
            }

            if (query.ExpiresAfter.HasValue)
            {
                where.AddCondition(TextColumns.ExpiresOn, ConditionOperator.GreaterThan, query.ExpiresAfter.Value);
            }

            if (query.RecipientUserId != null)
            {
                where.AddCondition(TextColumns.RecipientUserId, ConditionOperator.Equal, query.RecipientUserId);
            }

            if (query.DeliveryRequestedAfter.HasValue)
            {
                where.AddCondition(
                    TextColumns.DeliveryRequestedOn,
                    ConditionOperator.GreaterThan,
                    query.DeliveryRequestedAfter.Value);
            }

            if (query.EpisodeOpen.HasValue)
            {
                where.AddCondition(TextColumns.EpisodeOpen, ConditionOperator.Equal, query.EpisodeOpen.Value);
            }

            if (query.ShareStatus.HasValue)
            {
                where.AddCondition(TextColumns.ShareStatus, ConditionOperator.Equal, query.ShareStatus.Value);
            }

            if (query.ToEmpty != null)
            {
                FilterExpression either = where.AddFilter(LogicalOperator.Or);
                either.AddCondition(TextColumns.Markdown, ConditionOperator.NotNull);
                either.AddCondition(TextColumns.PlainHash, ConditionOperator.NotEqual, query.ToEmpty.HashOfEmptyText);
                either.AddCondition(TextColumns.Owner, ConditionOperator.NotEqual, query.ToEmpty.NotOwnedBy);
                either.AddCondition(CreatedBy, ConditionOperator.NotEqual, query.ToEmpty.NotOwnedBy);
            }

            if (query.ToRequestAgain != null)
            {
                FilterExpression any = where.AddFilter(LogicalOperator.Or);
                any.AddCondition(TextColumns.Owner, ConditionOperator.NotEqual, query.ToRequestAgain.NotOwnedBy);
                any.AddCondition(CreatedBy, ConditionOperator.NotEqual, query.ToRequestAgain.NotOwnedBy);
                any.AddCondition(TextColumns.EmailStatus, ConditionOperator.Equal, ChannelStatuses.Sending);
                FilterExpression hangs = any.AddFilter(LogicalOperator.And);
                hangs.AddCondition(TextColumns.DeliveryRequestedOn, ConditionOperator.LessThan, query.ToRequestAgain.RequestedBefore);
                FilterExpression pending = hangs.AddFilter(LogicalOperator.Or);
                pending.AddCondition(TextColumns.ShareStatus, ConditionOperator.Equal, ShareStatuses.Pending);
                pending.AddCondition(TextColumns.InAppStatus, ConditionOperator.Equal, ChannelStatuses.Pending);
                pending.AddCondition(TextColumns.EmailStatus, ConditionOperator.Equal, ChannelStatuses.Pending);
                pending.AddCondition(TextColumns.TeamsStatus, ConditionOperator.Equal, ChannelStatuses.Pending);
            }

            if (query.Order == RowOrder.KeyAscending)
            {
                expression.AddOrder(TextColumns.Key, OrderType.Ascending);
            }
            else if (query.Order == RowOrder.SavedOnDescending)
            {
                expression.AddOrder(TextColumns.SavedOn, OrderType.Descending);
            }
            else if (query.Order == RowOrder.EpisodeDescending)
            {
                expression.AddOrder(TextColumns.Episode, OrderType.Descending);
            }

            var rows = new List<TextRow>();
            foreach (Entity entity in _system.RetrieveMultiple(expression).Entities)
            {
                EntityReference owner = entity.GetAttributeValue<EntityReference>(TextColumns.Owner);
                EntityReference creator = entity.GetAttributeValue<EntityReference>(CreatedBy);
                DateTime? createdOn = entity.GetAttributeValue<DateTime?>(CreatedOn);
                object versionNumber;
                entity.Attributes.TryGetValue(VersionNumber, out versionNumber);
                rows.Add(new TextRow(
                    entity.Id,
                    TextRow.VersionFrom(entity.RowVersion, versionNumber),
                    owner == null ? Guid.Empty : owner.Id,
                    creator == null ? Guid.Empty : creator.Id,
                    createdOn.HasValue ? (DateTime?)createdOn.Value.ToUniversalTime() : null,
                    PlatformValues.FromEntity(entity)));
            }

            return rows;
        }

        public Guid Create(RowValues values)
        {
            try
            {
                // Without an id: the server assigns it, and no id can be taken by anyone.
                return _system.Create(PlatformValues.ToEntity(values));
            }
            catch (FaultException<OrganizationServiceFault> fault) when (IsConflict(RowWrite.Create, fault))
            {
                throw new RowConflictException("the key was taken by another request", fault);
            }
        }

        public void Update(Guid id, RowValues changes, string version)
        {
            Entity entity = PlatformValues.ToEntity(changes);
            entity.Id = id;
            entity.RowVersion = version;
            try
            {
                _system.Execute(new UpdateRequest
                {
                    Target = entity,
                    ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches,
                });
            }
            catch (FaultException<OrganizationServiceFault> fault) when (IsConflict(RowWrite.Update, fault))
            {
                throw new RowConflictException("the row was changed or deleted by another request", fault);
            }
        }

        public void UpdateLocking(Guid id, RowValues changes)
        {
            Entity entity = PlatformValues.ToEntity(changes);
            entity.Id = id;
            try
            {
                _system.Update(entity);
            }
            catch (FaultException<OrganizationServiceFault> fault) when (IsConflict(RowWrite.Update, fault))
            {
                throw new RowConflictException("the row was deleted by another request", fault);
            }
        }

        public void Delete(Guid id, string version)
        {
            try
            {
                _system.Execute(new DeleteRequest
                {
                    Target = new EntityReference(TextColumns.Table, id) { RowVersion = version },
                    ConcurrencyBehavior = ConcurrencyBehavior.IfRowVersionMatches,
                });
            }
            catch (FaultException<OrganizationServiceFault> fault) when (IsConflict(RowWrite.Delete, fault))
            {
                throw new RowConflictException("the row was changed or deleted by another request", fault);
            }
        }

        private static bool IsConflict(RowWrite write, FaultException<OrganizationServiceFault> fault)
        {
            return fault.Detail != null && RowConflicts.IsExpected(write, fault.Detail.ErrorCode);
        }
    }
}
