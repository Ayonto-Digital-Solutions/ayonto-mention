using System;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// Questions about rights, all asked as SYSTEM. Each has an answer for "no": the
    /// privilege query an empty list, the access query a set of rights without the one
    /// asked for, the user query no row.
    /// </summary>
    internal sealed class PlatformRights : IRights
    {
        private const string UserTable = "systemuser";
        private const string UserId = "systemuserid";
        private const string IsDisabled = "isdisabled";

        private readonly IOrganizationService _system;

        public PlatformRights(IOrganizationService system)
        {
            _system = system;
        }

        public bool HasPrivilege(Guid userId, string privilegeName)
        {
            if (string.IsNullOrEmpty(privilegeName))
            {
                // A table without the privilege gives nobody the right.
                return false;
            }

            var response = (RetrieveUserPrivilegeByPrivilegeNameResponse)_system.Execute(
                new RetrieveUserPrivilegeByPrivilegeNameRequest { UserId = userId, PrivilegeName = privilegeName });
            return response.RolePrivileges != null && response.RolePrivileges.Length > 0;
        }

        public RecordAccess Access(Guid userId, HostColumn column, string recordId)
        {
            Guid id;
            if (column == null || !Guid.TryParse(recordId, out id))
            {
                return new RecordAccess(false, false);
            }

            var response = (RetrievePrincipalAccessResponse)_system.Execute(new RetrievePrincipalAccessRequest
            {
                Principal = new EntityReference(UserTable, userId),
                Target = new EntityReference(column.Table, id),
            });
            AccessRights rights = response.AccessRights;
            return new RecordAccess(
                (rights & AccessRights.ReadAccess) == AccessRights.ReadAccess,
                (rights & AccessRights.WriteAccess) == AccessRights.WriteAccess);
        }

        public bool IsActiveUser(Guid userId)
        {
            var query = new QueryExpression(UserTable) { ColumnSet = new ColumnSet(UserId), TopCount = 1 };
            query.Criteria.AddCondition(UserId, ConditionOperator.Equal, userId);
            query.Criteria.AddCondition(IsDisabled, ConditionOperator.Equal, false);
            return _system.RetrieveMultiple(query).Entities.Count == 1;
        }
    }
}
