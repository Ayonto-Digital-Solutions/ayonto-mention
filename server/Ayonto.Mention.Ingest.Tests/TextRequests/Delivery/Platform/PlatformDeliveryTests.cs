using System;
using System.Collections.Generic;
using System.Linq;
using System.ServiceModel;
using Ayonto.Mention.Ingest.TextRequests;
using Ayonto.Mention.Ingest.TextRequests.Platform;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Metadata.Query;
using Microsoft.Xrm.Sdk.Organization;
using Microsoft.Xrm.Sdk.Query;
using Xunit;
using Label = Microsoft.Xrm.Sdk.Label;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// What the adapter of the delivery hands to the SDK, and what it makes of the answers.
    /// Everything it is asked for is decided elsewhere, so these tests look at names,
    /// parameters and types, and at the one thing it translates: a refusal.
    /// </summary>
    public sealed class PlatformDeliveryTests
    {
        private const string Table = "account";

        private static readonly Guid RecordId = new Guid("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
        private static readonly Guid Person = new Guid("55555555-5555-4555-8555-555555555555");
        private static readonly Guid SomebodyElse = new Guid("66666666-6666-4666-8666-666666666666");
        private static readonly Guid Queue = new Guid("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
        private static readonly Guid Activity = new Guid("99999999-9999-4999-8999-999999999999");

        private static readonly DeliveryTable Account = new DeliveryTable
        {
            Table = Table,
            PrimaryIdColumn = "accountid",
            PrimaryNameColumn = "name",
            Ownership = "UserOwned",
        };

        private readonly RecordingService _service = new RecordingService();

        private IDeliveryPlatform Platform
        {
            get { return new PlatformDelivery(null, _service); }
        }

        [Fact]
        public void an_e_mail_gets_the_id_it_is_given_and_refers_to_no_record()
        {
            Platform.CreateEmail(Message());
            Entity email = Assert.Single(_service.Created);
            Assert.Equal("email", email.LogicalName);
            Assert.Equal(Activity, email.Id);
            Assert.Equal(
                new[] { "description", "directioncode", "from", "subject", "to" },
                email.Attributes.Keys.OrderBy(name => name, StringComparer.Ordinal));
            Assert.Equal("A subject", email["subject"]);
            Assert.Equal("<p>A body</p>", email["description"]);
            Assert.Equal(true, email["directioncode"]);
            AssertParty(email, "from", "queue", Queue);
            AssertParty(email, "to", "systemuser", Person);
        }

        [Fact]
        public void an_e_mail_is_sent_and_deleted_by_its_id()
        {
            Platform.SendEmail(Activity);
            var send = Assert.IsType<SendEmailRequest>(Assert.Single(_service.Requests));
            Assert.Equal(Activity, send.EmailId);
            Assert.True(send.IssueSend);
            Assert.Equal(string.Empty, send.TrackingToken);

            Platform.DeleteEmail(Activity);
            Assert.Equal("email " + Activity.ToString("D"), Assert.Single(_service.Deleted));
        }

        [Fact]
        public void the_status_of_an_e_mail_is_asked_for_by_a_query()
        {
            Assert.Null(Platform.EmailStatus(Activity));
            _service.Rows["email"] = Row("email", "statuscode", new OptionSetValue(3));
            Assert.Equal(3, Platform.EmailStatus(Activity));
            AssertAsks("email", "activityid", Activity, "statuscode");
        }

        /// <summary>Only the fault of the platform says that nothing has happened (contract §10.2, `run.unanswered`).</summary>
        [Fact]
        public void a_fault_of_the_platform_is_a_refusal_and_nothing_else_is()
        {
            var calls = new Action[]
            {
                () => Platform.CreateEmail(Message()),
                () => Platform.SendEmail(Activity),
                () => Platform.GrantRead(Person, Account, RecordId),
            };
            foreach (Action call in calls)
            {
                _service.Failure = new FaultException<OrganizationServiceFault>(
                    new OrganizationServiceFault { Message = "Dana Winter may not" },
                    new FaultReason("Dana Winter may not"));
                PlatformRefusedException refused = Assert.Throws<PlatformRefusedException>(call);
                Assert.DoesNotContain("Dana Winter", refused.Message);
                Assert.Same(_service.Failure, refused.InnerException);

                foreach (Exception noAnswer in new Exception[] { new TimeoutException(), new FaultException("no detail"), new CommunicationException() })
                {
                    _service.Failure = noAnswer;
                    Assert.Same(noAnswer, Record.Exception(call));
                }
            }
        }

        [Fact]
        public void a_notification_carries_what_the_message_says()
        {
            var id = new Guid("77777777-7777-4777-8777-777777777777");
            _service.Answers["SendAppNotification"] = Response(new OrganizationResponse(), "NotificationId", id);
            Guid? notification = Platform.Notify(new InAppMessage
            {
                RecipientId = Person,
                Title = "A title",
                Body = "A body",
                ActionText = "Open record",
                Link = "?pagetype=entityrecord",
                TtlSeconds = 1209600,
            });

            Assert.Equal(id, notification);
            OrganizationRequest request = Assert.Single(_service.Requests);
            Assert.Equal("SendAppNotification", request.RequestName);
            Assert.Equal(
                new[] { "Actions", "Body", "Expiry", "IconType", "Recipient", "Title" },
                request.Parameters.Keys.OrderBy(name => name, StringComparer.Ordinal));
            Assert.Equal("A title", request["Title"]);
            Assert.Equal("A body", request["Body"]);
            Assert.Equal(1209600, request["Expiry"]);
            Assert.Equal(new OptionSetValue(100000004), request["IconType"]);
            Assert.Equal(new EntityReference("systemuser", Person), request["Recipient"]);
            Entity action = Assert.Single(((Entity)request["Actions"]).GetAttributeValue<EntityCollection>("actions").Entities);
            Assert.Equal("Open record", action["title"]);
            Assert.Equal("url", action.GetAttributeValue<Entity>("data")["type"]);
            Assert.Equal("?pagetype=entityrecord", action.GetAttributeValue<Entity>("data")["url"]);
        }

        [Fact]
        public void a_share_is_read_access_for_one_person_and_is_taken_back_from_him()
        {
            Platform.GrantRead(Person, Account, RecordId);
            var grant = Assert.IsType<GrantAccessRequest>(Assert.Single(_service.Requests));
            Assert.Equal(new EntityReference(Table, RecordId), grant.Target);
            Assert.Equal(new EntityReference("systemuser", Person), grant.PrincipalAccess.Principal);
            Assert.Equal(AccessRights.ReadAccess, grant.PrincipalAccess.AccessMask);

            Platform.Revoke(Person, Account, RecordId);
            var revoke = Assert.IsType<RevokeAccessRequest>(_service.Requests.Last());
            Assert.Equal(new EntityReference(Table, RecordId), revoke.Target);
            Assert.Equal(new EntityReference("systemuser", Person), revoke.Revokee);
        }

        [Theory]
        [InlineData(AccessRights.None, false, false)]
        [InlineData(AccessRights.ReadAccess, true, false)]
        [InlineData(AccessRights.ReadAccess | AccessRights.WriteAccess, true, true)]
        [InlineData(AccessRights.AppendToAccess, false, true)]
        public void a_share_counts_only_if_it_is_with_the_person_himself(AccessRights rights, bool read, bool more)
        {
            _service.Answers["RetrieveSharedPrincipalsAndAccess"] = Response(
                new RetrieveSharedPrincipalsAndAccessResponse(),
                "PrincipalAccesses",
                new[]
                {
                    new PrincipalAccess { Principal = new EntityReference("systemuser", SomebodyElse), AccessMask = AccessRights.DeleteAccess },
                    new PrincipalAccess { Principal = new EntityReference("team", Person), AccessMask = AccessRights.DeleteAccess },
                    new PrincipalAccess { Principal = new EntityReference("systemuser", Person), AccessMask = rights },
                });
            OwnShare share = Platform.ShareWith(Person, Account, RecordId);
            Assert.Equal(read, share.Read);
            Assert.Equal(more, share.More);
            var request = Assert.IsType<RetrieveSharedPrincipalsAndAccessRequest>(Assert.Single(_service.Requests));
            Assert.Equal(new EntityReference(Table, RecordId), request.Target);
        }

        [Theory]
        [InlineData(AccessRights.None, false, false)]
        [InlineData(AccessRights.ReadAccess, true, false)]
        [InlineData(AccessRights.ShareAccess, false, true)]
        [InlineData(AccessRights.ReadAccess | AccessRights.ShareAccess | AccessRights.WriteAccess, true, true)]
        public void access_is_asked_for_with_one_record(AccessRights rights, bool read, bool share)
        {
            _service.Answers["RetrievePrincipalAccess"] = Response(new RetrievePrincipalAccessResponse(), "AccessRights", rights);
            RecordAccess access = Platform.AccessOf(Person, Account, RecordId);
            Assert.Equal(read, access.Read);
            Assert.Equal(share, access.Share);
            var request = Assert.IsType<RetrievePrincipalAccessRequest>(Assert.Single(_service.Requests));
            Assert.Equal(new EntityReference(Table, RecordId), request.Target);
            Assert.Equal(new EntityReference("systemuser", Person), request.Principal);
        }

        [Fact]
        public void what_is_not_there_has_an_empty_answer()
        {
            Assert.Null(Platform.FindRecord(Account, RecordId, "name"));
            Assert.Null(Platform.FindPerson(Person));
            Assert.Null(Platform.LanguageOf(Person));
            Assert.Null(Platform.BaseLanguage());
            Assert.Null(Platform.AddressOf(Person));
            Assert.False(Platform.HasQueue(Queue));
            Assert.Empty(_service.Requests);
        }

        [Fact]
        public void rows_are_asked_for_by_their_id_and_only_the_columns_that_are_needed()
        {
            _service.Rows[Table] = Row(Table, "name", "Example Ltd");
            Assert.Equal("Example Ltd", Platform.FindRecord(Account, RecordId, "name").Name);
            AssertAsks(Table, "accountid", RecordId, "name");
            Assert.Null(Platform.FindRecord(Account, RecordId, null).Name);
            AssertAsks(Table, "accountid", RecordId, "accountid");

            Entity user = Row("systemuser", "fullname", "Dana Winter");
            user["isdisabled"] = true;
            user["internalemailaddress"] = "dana.winter@example.com";
            _service.Rows["systemuser"] = user;
            DeliveryPerson person = Platform.FindPerson(Person);
            Assert.Equal("Dana Winter", person.FullName);
            Assert.True(person.Disabled);
            AssertAsks("systemuser", "systemuserid", Person, "fullname", "isdisabled");
            Assert.Equal("dana.winter@example.com", Platform.AddressOf(Person));
            AssertAsks("systemuser", "systemuserid", Person, "internalemailaddress");

            _service.Rows["usersettings"] = Row("usersettings", "uilanguageid", 1031);
            Assert.Equal(1031, Platform.LanguageOf(Person));
            AssertAsks("usersettings", "systemuserid", Person, "uilanguageid");
            _service.Rows["organization"] = Row("organization", "languagecode", 1033);
            Assert.Equal(1033, Platform.BaseLanguage());
            _service.Rows["queue"] = Row("queue", "queueid", Queue);
            Assert.True(Platform.HasQueue(Queue));
            AssertAsks("queue", "queueid", Queue, "queueid");
        }

        [Fact]
        public void the_address_of_the_environment_is_the_one_of_the_web_application()
        {
            var detail = new OrganizationDetail();
            detail.Endpoints[EndpointType.OrganizationService] = "https://api.example.com";
            _service.Answers["RetrieveCurrentOrganization"] = Response(new RetrieveCurrentOrganizationResponse(), "Detail", detail);
            Assert.Null(Platform.WebApplication());
            detail.Endpoints[EndpointType.WebApplication] = "https://org.example.com/";
            Assert.Equal("https://org.example.com/", Platform.WebApplication());
            Assert.All(
                _service.Requests,
                request => Assert.Equal(EndpointAccessType.Default, Assert.IsType<RetrieveCurrentOrganizationRequest>(request).AccessType));
        }

        [Fact]
        public void the_facts_of_a_table_name_its_labels_and_whether_its_name_is_secured()
        {
            var field = new StringAttributeMetadata { LogicalName = "description", DisplayName = Labels(1033, "Description", 1031, "Beschreibung") };
            var name = new StringAttributeMetadata { LogicalName = "name", DisplayName = Labels(1033, "Name") };
            Set(field, "IsSecured", false);
            Set(name, "IsSecured", true);
            var account = new EntityMetadata { LogicalName = Table, DisplayName = Labels(1033, "Account") };
            Set(account, "OwnershipType", OwnershipTypes.UserOwned);
            Set(account, "PrimaryIdAttribute", "accountid");
            Set(account, "PrimaryNameAttribute", "name");
            Set(account, "Attributes", new AttributeMetadata[] { field, name });
            Set(account, "Privileges", new[] { Privilege("prvWriteAccount", PrivilegeType.Write), Privilege("prvReadAccount", PrivilegeType.Read) });
            AnswerMetadata(account);

            DeliveryTable facts = Platform.FindTable(Table, "description");
            Assert.Equal(Table, facts.Table);
            Assert.Equal("accountid", facts.PrimaryIdColumn);
            Assert.Equal("name", facts.PrimaryNameColumn);
            Assert.Equal("UserOwned", facts.Ownership);
            Assert.Equal("Account", facts.TableLabels[1033]);
            Assert.Equal(new[] { "Beschreibung", "Description" }, facts.ColumnLabels.OrderBy(label => label.Key).Select(label => label.Value));
            Assert.True(facts.IsPrimaryNameSecured);
            Assert.Equal("prvReadAccount", facts.ReadPrivilege);

            // Either condition is enough: the one column by its name, and the primary name.
            var query = (EntityQueryExpression)((RetrieveMetadataChangesRequest)_service.Requests.Single()).Query;
            Assert.Equal(LogicalOperator.Or, query.AttributeQuery.Criteria.FilterOperator);
            Assert.Equal(new[] { "LogicalName", "IsPrimaryName" }, query.AttributeQuery.Criteria.Conditions.Select(condition => condition.PropertyName));
            Assert.Equal(new object[] { "description", true }, query.AttributeQuery.Criteria.Conditions.Select(condition => condition.Value));
            Assert.All(query.AttributeQuery.Criteria.Conditions, condition => Assert.Equal(MetadataConditionOperator.Equals, condition.ConditionOperator));
            MetadataConditionExpression table = Assert.Single(query.Criteria.Conditions);
            Assert.Equal("LogicalName", table.PropertyName);
            Assert.Equal(Table, table.Value);

            // What is not asked for comes back empty, and would read like an answer.
            Assert.False(query.Properties.AllProperties);
            Assert.Equal(
                new[] { "Attributes", "DisplayName", "LogicalName", "OwnershipType", "PrimaryIdAttribute", "PrimaryNameAttribute", "Privileges" },
                query.Properties.PropertyNames.OrderBy(property => property, StringComparer.Ordinal));
            Assert.False(query.AttributeQuery.Properties.AllProperties);
            Assert.Equal(
                new[] { "DisplayName", "IsSecured", "LogicalName" },
                query.AttributeQuery.Properties.PropertyNames.OrderBy(property => property, StringComparer.Ordinal));
        }

        /// <summary>Whoever cannot tell what is protected must not say that nothing is.</summary>
        [Fact]
        public void what_nobody_says_about_column_security_is_no_all_clear()
        {
            Assert.Null(NameSecured(null));
            Assert.Null(NameSecured(new AttributeMetadata[0]));

            // The name does not come along, and whatever else is open says nothing about it.
            Assert.Null(NameSecured(Column("description", false)));
            Assert.Null(NameSecured(Column("name", null)));
            Assert.False(NameSecured(Column("description", true), Column("name", false)));
            Assert.True(NameSecured(Column("description", false), Column("name", true)));
        }

        private bool? NameSecured(params AttributeMetadata[] columns)
        {
            var table = new EntityMetadata { LogicalName = Table };
            Set(table, "PrimaryNameAttribute", "name");
            Set(table, "Attributes", columns);
            AnswerMetadata(table);
            return Platform.FindTable(Table, "description").IsPrimaryNameSecured;
        }

        private static AttributeMetadata Column(string name, bool? secured)
        {
            var column = new StringAttributeMetadata { LogicalName = name };
            Set(column, "IsSecured", secured);
            return column;
        }

        [Fact]
        public void a_table_that_is_not_there_is_none()
        {
            AnswerMetadata();
            Assert.Null(Platform.FindTable("ayonto_example", "description"));
            Assert.False(Platform.HasTable("ayonto_teamsmessage"));
            AnswerMetadata(new EntityMetadata { LogicalName = "ayonto_teamsmessage" });
            Assert.True(Platform.HasTable("ayonto_teamsmessage"));
        }

        [Fact]
        public void a_row_for_teams_holds_every_column_as_text()
        {
            Platform.CreateRow("ayonto_teamsmessage", new[]
            {
                new KeyValuePair<string, string>("ayonto_title", "A title"),
                new KeyValuePair<string, string>("ayonto_link", "https://org.example.com/main.aspx"),
            });
            Entity row = Assert.Single(_service.Created);
            Assert.Equal("ayonto_teamsmessage", row.LogicalName);
            Assert.Equal(2, row.Attributes.Count);
            Assert.Equal("A title", row["ayonto_title"]);
            Assert.Equal("https://org.example.com/main.aspx", row["ayonto_link"]);
        }

        private static EmailMessage Message()
        {
            return new EmailMessage
            {
                Id = Activity,
                QueueId = Queue,
                RecipientId = Person,
                Subject = "A subject",
                Html = "<p>A body</p>",
            };
        }

        private static void AssertParty(Entity email, string column, string table, Guid id)
        {
            Entity party = Assert.Single(email.GetAttributeValue<EntityCollection>(column).Entities);
            Assert.Equal("activityparty", party.LogicalName);
            Assert.Equal(new EntityReference(table, id), party["partyid"]);
        }

        private void AssertAsks(string table, string idColumn, Guid id, params string[] columns)
        {
            QueryExpression query = _service.Queries.Last();
            Assert.Equal(table, query.EntityName);
            Assert.False(query.ColumnSet.AllColumns);
            Assert.Equal(columns, query.ColumnSet.Columns);
            ConditionExpression condition = Assert.Single(query.Criteria.Conditions);
            Assert.Equal(idColumn, condition.AttributeName);
            Assert.Equal(ConditionOperator.Equal, condition.Operator);
            Assert.Equal(id, Assert.Single(condition.Values));
        }

        private void AnswerMetadata(params EntityMetadata[] tables)
        {
            var collection = new EntityMetadataCollection();
            collection.AddRange(tables);
            _service.Answers["RetrieveMetadataChanges"] = Response(
                new RetrieveMetadataChangesResponse(),
                "EntityMetadata",
                collection);
        }

        private static Entity Row(string table, string column, object value)
        {
            var row = new Entity(table);
            row[column] = value;
            return row;
        }

        private static OrganizationResponse Response(OrganizationResponse response, string name, object value)
        {
            response.Results[name] = value;
            return response;
        }

        private static Label Labels(params object[] languagesAndNames)
        {
            var label = new Label();
            for (int at = 0; at < languagesAndNames.Length; at += 2)
            {
                label.LocalizedLabels.Add(new LocalizedLabel((string)languagesAndNames[at + 1], (int)languagesAndNames[at]));
            }

            return label;
        }

        private static SecurityPrivilegeMetadata Privilege(string name, PrivilegeType type)
        {
            var privilege = (SecurityPrivilegeMetadata)Activator.CreateInstance(typeof(SecurityPrivilegeMetadata), true);
            Set(privilege, "Name", name);
            Set(privilege, "PrivilegeType", type);
            return privilege;
        }

        /// <summary>What only the platform sets has no setter anybody else could use.</summary>
        private static void Set(object metadata, string property, object value)
        {
            metadata.GetType().GetProperty(property).GetSetMethod(true).Invoke(metadata, new[] { value });
        }

        /// <summary>Takes down what it is given, answers what it was told to, and fails if it is to.</summary>
        private sealed class RecordingService : IOrganizationService
        {
            public Dictionary<string, OrganizationResponse> Answers { get; } =
                new Dictionary<string, OrganizationResponse>(StringComparer.Ordinal);

            public Dictionary<string, Entity> Rows { get; } = new Dictionary<string, Entity>(StringComparer.Ordinal);

            public List<OrganizationRequest> Requests { get; } = new List<OrganizationRequest>();

            public List<QueryExpression> Queries { get; } = new List<QueryExpression>();

            public List<Entity> Created { get; } = new List<Entity>();

            public List<string> Deleted { get; } = new List<string>();

            public Exception Failure { get; set; }

            public Guid Create(Entity entity)
            {
                Fail();
                Created.Add(entity);
                return entity.Id;
            }

            public OrganizationResponse Execute(OrganizationRequest request)
            {
                Fail();
                Requests.Add(request);
                OrganizationResponse answer;
                return Answers.TryGetValue(request.RequestName, out answer) ? answer : new OrganizationResponse();
            }

            public EntityCollection RetrieveMultiple(QueryBase query)
            {
                Fail();
                var expression = (QueryExpression)query;
                Queries.Add(expression);
                Entity row;
                return Rows.TryGetValue(expression.EntityName, out row)
                    ? new EntityCollection(new List<Entity> { row })
                    : new EntityCollection();
            }

            public void Delete(string entityName, Guid id)
            {
                Fail();
                Deleted.Add(entityName + " " + id.ToString("D"));
            }

            public Entity Retrieve(string entityName, Guid id, ColumnSet columnSet)
            {
                throw new NotSupportedException("a row that is gone would be a fault; the delivery asks with queries");
            }

            public void Update(Entity entity)
            {
                throw new NotSupportedException("the delivery changes nothing but its own rows, and not here");
            }

            public void Associate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection related)
            {
                throw new NotSupportedException();
            }

            public void Disassociate(string entityName, Guid id, Relationship relationship, EntityReferenceCollection related)
            {
                throw new NotSupportedException();
            }

            private void Fail()
            {
                if (Failure != null)
                {
                    throw Failure;
                }
            }
        }
    }
}
