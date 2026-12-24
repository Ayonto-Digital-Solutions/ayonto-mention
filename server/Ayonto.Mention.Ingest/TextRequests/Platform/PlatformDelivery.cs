using System;
using System.Collections.Generic;
using System.ServiceModel;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Organization;
using Microsoft.Xrm.Sdk.Query;
using Label = Microsoft.Xrm.Sdk.Label;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// The accesses of the delivery, carried across to the SDK. It decides nothing. All
    /// calls run as SYSTEM, and whatever can be asked with a query is: a question about
    /// something that is not there has an empty answer then, not a fault (contract §6.5).
    ///
    /// One exception is given another name, <see cref="Answered"/>: what a refusal means is
    /// decided in the core, which does not know the SDK.
    ///
    /// The messages and their parameters, as Microsoft documents them:
    /// SendAppNotification: https://learn.microsoft.com/power-apps/developer/model-driven-apps/clientapi/send-in-app-notifications
    /// GrantAccess, RevokeAccess, RetrieveSharedPrincipalsAndAccess, RetrievePrincipalAccess:
    /// https://learn.microsoft.com/power-apps/developer/data-platform/security-sharing-assigning
    /// SendEmail: https://learn.microsoft.com/dotnet/api/microsoft.crm.sdk.messages.sendemailrequest
    /// RetrieveCurrentOrganization: https://learn.microsoft.com/dotnet/api/microsoft.crm.sdk.messages.retrievecurrentorganizationrequest
    /// </summary>
    public sealed class PlatformDelivery : IDeliveryPlatform
    {
        private const string LogicalName = "LogicalName";
        private const string IsSecured = "IsSecured";
        private const string UserTable = "systemuser";
        private const string UserId = "systemuserid";
        private const string FullName = "fullname";
        private const string IsDisabled = "isdisabled";
        private const string EmailAddress = "internalemailaddress";
        private const string QueueTable = "queue";
        private const string QueueId = "queueid";
        private const string EmailTable = "email";
        private const string ActivityId = "activityid";
        private const string StatusCode = "statuscode";
        private const string UserSettingsTable = "usersettings";
        private const string UserLanguage = "uilanguageid";
        private const string OrganizationTable = "organization";
        private const string BaseLanguageCode = "languagecode";

        /// <summary>The icon `Mention` of a notification.</summary>
        private const int MentionIcon = 100000004;

        private readonly IOrganizationService _system;

        /// <summary>The factory stays unused: nothing the delivery does, it does as anybody but SYSTEM.</summary>
        public PlatformDelivery(IOrganizationServiceFactory factory, IOrganizationService system)
        {
            _system = system;
        }

        public DeliveryTable FindTable(string table, string column)
        {
            // The column for its display name, and every one that column security protects.
            var attributes = new MetadataFilterExpression(LogicalOperator.Or);
            attributes.Conditions.Add(new MetadataConditionExpression(
                LogicalName,
                MetadataConditionOperator.Equals,
                column));
            attributes.Conditions.Add(new MetadataConditionExpression(
                IsSecured,
                MetadataConditionOperator.Equals,
                true));
            EntityMetadata found = Ask(
                table,
                new MetadataPropertiesExpression(
                    LogicalName,
                    "OwnershipType",
                    "PrimaryIdAttribute",
                    "PrimaryNameAttribute",
                    "Privileges",
                    "DisplayName",
                    "Attributes"),
                new AttributeQueryExpression
                {
                    Criteria = attributes,
                    Properties = new MetadataPropertiesExpression(LogicalName, IsSecured, "DisplayName"),
                });
            if (found == null)
            {
                return null;
            }

            var secured = new List<string>();
            var facts = new DeliveryTable
            {
                Table = table,
                PrimaryIdColumn = found.PrimaryIdAttribute,
                PrimaryNameColumn = found.PrimaryNameAttribute,
                Ownership = found.OwnershipType.HasValue ? found.OwnershipType.Value.ToString() : null,
                TableLabels = Labels(found.DisplayName),
                ColumnLabels = Labels(null),

                // No answer is not the answer that nothing is protected.
                SecuredColumns = found.Attributes == null ? null : secured,
            };
            foreach (AttributeMetadata attribute in found.Attributes ?? new AttributeMetadata[0])
            {
                if (string.Equals(attribute.LogicalName, column, StringComparison.Ordinal))
                {
                    facts.ColumnLabels = Labels(attribute.DisplayName);
                }

                // The query asks for those that are secured: one that does not say so counts as such.
                if (attribute.IsSecured != false)
                {
                    secured.Add(attribute.LogicalName);
                }
            }

            foreach (SecurityPrivilegeMetadata privilege in found.Privileges ?? new SecurityPrivilegeMetadata[0])
            {
                if (privilege.PrivilegeType == PrivilegeType.Read)
                {
                    facts.ReadPrivilege = privilege.Name;
                }
            }

            return facts;
        }

        public DeliveryRecord FindRecord(DeliveryTable table, Guid recordId, string nameColumn)
        {
            Entity record = First(table.Table, table.PrimaryIdColumn, recordId, nameColumn ?? table.PrimaryIdColumn);
            return record == null
                ? null
                : new DeliveryRecord(nameColumn == null ? null : record.GetAttributeValue<string>(nameColumn));
        }

        public DeliveryPerson FindPerson(Guid userId)
        {
            Entity user = First(UserTable, UserId, userId, FullName, IsDisabled);
            return user == null
                ? null
                : new DeliveryPerson(user.GetAttributeValue<string>(FullName), user.GetAttributeValue<bool>(IsDisabled));
        }

        public int? LanguageOf(Guid userId)
        {
            Entity settings = First(UserSettingsTable, UserId, userId, UserLanguage);
            return settings == null ? null : settings.GetAttributeValue<int?>(UserLanguage);
        }

        public int? BaseLanguage()
        {
            var query = new QueryExpression(OrganizationTable) { ColumnSet = new ColumnSet(BaseLanguageCode), TopCount = 1 };
            DataCollection<Entity> found = _system.RetrieveMultiple(query).Entities;
            return found.Count == 0 ? null : found[0].GetAttributeValue<int?>(BaseLanguageCode);
        }

        public string WebApplication()
        {
            var response = (RetrieveCurrentOrganizationResponse)_system.Execute(
                new RetrieveCurrentOrganizationRequest { AccessType = EndpointAccessType.Default });
            string address;
            return response.Detail.Endpoints.TryGetValue(EndpointType.WebApplication, out address) ? address : null;
        }

        public RecordAccess AccessOf(Guid userId, DeliveryTable table, Guid recordId)
        {
            var response = (RetrievePrincipalAccessResponse)_system.Execute(new RetrievePrincipalAccessRequest
            {
                Principal = User(userId),
                Target = Record(table, recordId),
            });
            return new RecordAccess(
                (response.AccessRights & AccessRights.ReadAccess) == AccessRights.ReadAccess,
                (response.AccessRights & AccessRights.WriteAccess) == AccessRights.WriteAccess,
                (response.AccessRights & AccessRights.ShareAccess) == AccessRights.ShareAccess);
        }

        public OwnShare ShareWith(Guid userId, DeliveryTable table, Guid recordId)
        {
            var response = (RetrieveSharedPrincipalsAndAccessResponse)_system.Execute(
                new RetrieveSharedPrincipalsAndAccessRequest { Target = Record(table, recordId) });
            AccessRights rights = AccessRights.None;
            foreach (PrincipalAccess shared in response.PrincipalAccesses ?? new PrincipalAccess[0])
            {
                if (shared.Principal.Id == userId
                    && string.Equals(shared.Principal.LogicalName, UserTable, StringComparison.Ordinal))
                {
                    rights |= shared.AccessMask;
                }
            }

            return new OwnShare(
                (rights & AccessRights.ReadAccess) == AccessRights.ReadAccess,
                (rights & ~AccessRights.ReadAccess) != AccessRights.None);
        }

        public void GrantRead(Guid userId, DeliveryTable table, Guid recordId)
        {
            Answered(() => _system.Execute(new GrantAccessRequest
            {
                Target = Record(table, recordId),
                PrincipalAccess = new PrincipalAccess
                {
                    Principal = User(userId),
                    AccessMask = AccessRights.ReadAccess,
                },
            }));
        }

        public void Revoke(Guid userId, DeliveryTable table, Guid recordId)
        {
            _system.Execute(new RevokeAccessRequest
            {
                Target = Record(table, recordId),
                Revokee = User(userId),
            });
        }

        /// <summary>
        /// Late bound: the SDK has no class for this message. `Title` and `Body` do not
        /// support Markdown, so a name with brackets stays a name; `OverrideContent`, which
        /// does, is not sent. `Expiry` is the lifetime in seconds.
        /// </summary>
        public Guid? Notify(InAppMessage message)
        {
            var action = new Entity();
            action["title"] = message.ActionText;
            var target = new Entity();
            target["type"] = "url";
            target["url"] = message.Link;
            action["data"] = target;
            var actions = new Entity();
            actions["actions"] = new EntityCollection(new List<Entity> { action });

            var request = new OrganizationRequest("SendAppNotification");
            request["Title"] = message.Title;
            request["Body"] = message.Body;
            request["Recipient"] = User(message.RecipientId);
            request["IconType"] = new OptionSetValue(MentionIcon);
            request["Expiry"] = message.TtlSeconds;
            request["Actions"] = actions;

            object id;
            return _system.Execute(request).Results.TryGetValue("NotificationId", out id) ? id as Guid? : null;
        }

        public bool HasQueue(Guid queueId)
        {
            return First(QueueTable, QueueId, queueId, QueueId) != null;
        }

        public string AddressOf(Guid userId)
        {
            Entity user = First(UserTable, UserId, userId, EmailAddress);
            return user == null ? null : user.GetAttributeValue<string>(EmailAddress);
        }

        /// <summary>Without `regardingobjectid`: the activity refers to no record.</summary>
        public void CreateEmail(EmailMessage message)
        {
            var email = new Entity(EmailTable, message.Id);
            email["subject"] = message.Subject;
            email["description"] = message.Html;
            email["directioncode"] = true;
            email["from"] = Party(new EntityReference(QueueTable, message.QueueId));
            email["to"] = Party(User(message.RecipientId));
            Answered(() => _system.Create(email));
        }

        /// <summary>The token is empty: nobody is to answer this e-mail into the environment.</summary>
        public void SendEmail(Guid activityId)
        {
            Answered(() => _system.Execute(new SendEmailRequest
            {
                EmailId = activityId,
                IssueSend = true,
                TrackingToken = string.Empty,
            }));
        }

        public int? EmailStatus(Guid activityId)
        {
            Entity email = First(EmailTable, ActivityId, activityId, StatusCode);
            return email == null ? (int?)null : email.GetAttributeValue<OptionSetValue>(StatusCode).Value;
        }

        public void DeleteEmail(Guid activityId)
        {
            _system.Delete(EmailTable, activityId);
        }

        public bool HasTable(string table)
        {
            return Ask(table, new MetadataPropertiesExpression(LogicalName), null) != null;
        }

        public void CreateRow(string table, IReadOnlyList<KeyValuePair<string, string>> columns)
        {
            var row = new Entity(table);
            foreach (KeyValuePair<string, string> column in columns)
            {
                row[column.Key] = column.Value;
            }

            _system.Create(row);
        }

        /// <summary>
        /// The fault of the platform is a refusal, and gets the name the core knows it by.
        /// Everything else goes on as it is: a call without an answer.
        /// </summary>
        private static void Answered(Action call)
        {
            try
            {
                call();
            }
            catch (FaultException<OrganizationServiceFault> fault)
            {
                throw new PlatformRefusedException(fault);
            }
        }

        private static EntityCollection Party(EntityReference who)
        {
            var party = new Entity("activityparty");
            party["partyid"] = who;
            return new EntityCollection(new List<Entity> { party });
        }

        private static EntityReference User(Guid userId)
        {
            return new EntityReference(UserTable, userId);
        }

        private static EntityReference Record(DeliveryTable table, Guid recordId)
        {
            return new EntityReference(table.Table, recordId);
        }

        private static IReadOnlyDictionary<int, string> Labels(Label name)
        {
            var labels = new Dictionary<int, string>();
            if (name != null && name.LocalizedLabels != null)
            {
                foreach (LocalizedLabel label in name.LocalizedLabels)
                {
                    labels[label.LanguageCode] = label.Label;
                }
            }

            return labels;
        }

        private Entity First(string table, string idColumn, Guid id, params string[] columns)
        {
            var query = new QueryExpression(table) { ColumnSet = new ColumnSet(columns), TopCount = 1 };
            query.Criteria.AddCondition(idColumn, ConditionOperator.Equal, id);
            DataCollection<Entity> found = _system.RetrieveMultiple(query).Entities;
            return found.Count == 0 ? null : found[0];
        }

        private EntityMetadata Ask(string table, MetadataPropertiesExpression properties, AttributeQueryExpression attributes)
        {
            var named = new MetadataFilterExpression(LogicalOperator.And);
            named.Conditions.Add(new MetadataConditionExpression(LogicalName, MetadataConditionOperator.Equals, table));
            var query = new EntityQueryExpression { Criteria = named, Properties = properties };
            if (attributes != null)
            {
                query.AttributeQuery = attributes;
            }

            var response = (RetrieveMetadataChangesResponse)_system.Execute(
                new RetrieveMetadataChangesRequest { Query = query });
            foreach (EntityMetadata entity in response.EntityMetadata ?? new EntityMetadataCollection())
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
