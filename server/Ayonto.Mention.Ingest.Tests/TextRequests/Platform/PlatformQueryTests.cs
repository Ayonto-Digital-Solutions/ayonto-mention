using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using Ayonto.Mention.Ingest.Tests.Fakes;
using Ayonto.Mention.Ingest.TextRequests;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text.Platform
{
    /// <summary>
    /// What the adapters ask the platform for, as the query they hand over. The fake
    /// platform answers a <see cref="RowQuery"/> by itself; whether the adapter asks the
    /// same is seen here alone. A swapped order or an `or` in the place of an `and` would
    /// pass every other test.
    /// </summary>
    public sealed class PlatformQueryTests
    {
        private static readonly Guid Owner = new Guid("51515151-5151-4151-8151-515151515151");
        private static readonly Guid Row = new Guid("0a000000-0000-4000-8000-00000000000a");
        private static readonly Guid Caller = new Guid("22222222-2222-4222-8222-222222222222");
        private static readonly DateTime Moment = new DateTime(2026, 12, 18, 19, 0, 0, DateTimeKind.Utc);

        private const string Genuine = "ownerid Equal Guid 51515151-5151-4151-8151-515151515151; createdby Equal Guid 51515151-5151-4151-8151-515151515151";
        private const string Planted = "ownerid NotEqual Guid 51515151-5151-4151-8151-515151515151; createdby NotEqual Guid 51515151-5151-4151-8151-515151515151";

        /// <summary>The adapter is internal; its interface is not.</summary>
        private static T Adapter<T>(string name, params object[] services)
        {
            Type type = typeof(ITextRows).Assembly.GetType("Ayonto.Mention.Ingest.TextRequests.Platform." + name, true);
            return (T)Activator.CreateInstance(type, services);
        }

        private static QueryExpression Asked(RowQuery query)
        {
            var service = new FakeOrganizationService();
            Assert.Empty(Adapter<ITextRows>("PlatformTextRows", service).Query(query));
            return Assert.Single(service.Queries);
        }

        private static string Where(RowQuery query)
        {
            return Text(Asked(query).Criteria);
        }

        /// <summary>A filter as text: every condition with its operator and the type of its value.</summary>
        private static string Text(FilterExpression filter)
        {
            var parts = new List<string>();
            foreach (ConditionExpression condition in filter.Conditions)
            {
                var part = new StringBuilder(condition.AttributeName).Append(' ').Append(condition.Operator);
                foreach (object value in condition.Values)
                {
                    part.Append(' ').Append(value.GetType().Name).Append(' ').Append(
                        value is DateTime
                            ? ((DateTime)value).ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture) + " " + ((DateTime)value).Kind
                            : Convert.ToString(value, CultureInfo.InvariantCulture));
                }

                parts.Add(part.ToString());
            }

            foreach (FilterExpression inner in filter.Filters)
            {
                parts.Add(Text(inner));
            }

            return filter.FilterOperator.ToString().ToLowerInvariant() + "(" + string.Join("; ", parts) + ")";
        }

        [Fact]
        public void a_query_names_the_table_its_upper_bound_and_the_columns()
        {
            QueryExpression asked = Asked(new RowQuery { Id = Row, Most = 7, Columns = new[] { "ayonto_data", "ownerid" } });
            Assert.Equal("ayonto_text", asked.EntityName);
            Assert.Equal(7, asked.TopCount);
            Assert.False(asked.ColumnSet.AllColumns);
            Assert.Equal(new[] { "ownerid", "createdby", "createdon", "versionnumber", "ayonto_data" }, asked.ColumnSet.Columns);
            Assert.Empty(asked.Orders);
            Assert.Empty(asked.LinkEntities);
            Assert.Equal("and(ayonto_textid Equal Guid 0a000000-0000-4000-8000-00000000000a)", Text(asked.Criteria));
        }

        [Fact]
        public void the_plug_ins_own_rows_are_those_it_owns_and_has_created()
        {
            Assert.Equal("and(" + Genuine + ")", Where(new RowQuery { GenuineFor = Owner, Most = 1 }));
            Assert.Equal(
                "and(ownerid Equal Guid 51515151-5151-4151-8151-515151515151)",
                Where(new RowQuery { OwnerId = Owner, Most = 1 }));
        }

        [Fact]
        public void every_plain_condition_holds_together_with_the_others()
        {
            Assert.Equal(
                "and(ayonto_key Equal String m|a; ayonto_key Like String m|a|%; ayonto_key GreaterThan String m|a|b; "
                    + "ayonto_kind Equal Int32 141440004; ayonto_plainhash Equal String abc; ayonto_sourcefield Equal String description; "
                    + "ayonto_expireson GreaterThan DateTime 2026-12-18T19:00:00 Utc; ayonto_recipientuserid Equal String someone; "
                    + "ayonto_deliveryrequestedon GreaterThan DateTime 2026-12-18T19:00:00 Utc; ayonto_episodeopen Equal Boolean True; "
                    + "ayonto_sharestatus Equal Int32 141440004)",
                Where(new RowQuery
                {
                    Key = "m|a",
                    KeyPattern = "m|a|%",
                    KeyAfter = "m|a|b",
                    Kind = RowKinds.Mention,
                    PlainHash = "abc",
                    SourceField = "description",
                    ExpiresAfter = Moment,
                    RecipientUserId = "someone",
                    DeliveryRequestedAfter = Moment,
                    EpisodeOpen = true,
                    ShareStatus = ShareStatuses.Granted,
                    Most = 1,
                }));
            Assert.Equal("and(ayonto_episodeopen Equal Boolean False)", Where(new RowQuery { EpisodeOpen = false, Most = 1 }));
        }

        [Fact]
        public void the_orders_are_the_ones_the_searches_rely_on()
        {
            var expected = new Dictionary<RowOrder, string>
            {
                [RowOrder.None] = null,
                [RowOrder.KeyAscending] = "ayonto_key Ascending",
                [RowOrder.SavedOnDescending] = "ayonto_savedon Descending",
                [RowOrder.EpisodeDescending] = "ayonto_episode Descending",
            };
            foreach (RowOrder order in Enum.GetValues(typeof(RowOrder)))
            {
                DataCollection<OrderExpression> orders = Asked(new RowQuery { Order = order, Most = 1 }).Orders;
                if (expected[order] == null)
                {
                    Assert.Empty(orders);
                    continue;
                }

                OrderExpression only = Assert.Single(orders);
                Assert.Equal(expected[order], only.AttributeName + " " + only.OrderType);
            }
        }

        [Fact]
        public void the_clean_up_finds_field_states_with_markdown_with_names_or_planted()
        {
            Assert.Equal(
                "and(ayonto_key Like String f|%; or(ayonto_markdown NotNull; ayonto_plainhash NotEqual String empty; " + Planted + "))",
                Where(new RowQuery { KeyPattern = "f|%", ToEmpty = new FieldStatesToEmpty(Owner, "empty"), Most = 1 }));
        }

        [Fact]
        public void the_clean_up_finds_mentions_that_hang_wait_for_a_confirmation_or_are_planted()
        {
            // Hanging is both: asked for long ago, and one of the four still pending.
            Assert.Equal(
                "and(ayonto_key Like String m|%; or(" + Planted + "; ayonto_emailstatus Equal Int32 141440006; "
                    + "and(ayonto_deliveryrequestedon LessThan DateTime 2026-12-18T19:00:00 Utc; "
                    + "or(ayonto_sharestatus Equal Int32 141440002; ayonto_inappstatus Equal Int32 141440002; "
                    + "ayonto_emailstatus Equal Int32 141440002; ayonto_teamsstatus Equal Int32 141440002))))",
                Where(new RowQuery { KeyPattern = "m|%", ToRequestAgain = new MentionsToRequestAgain(Owner, Moment), Most = 1 }));
        }

        [Fact]
        public void a_person_is_looked_up_as_the_caller_and_never_as_system()
        {
            var system = new FakeOrganizationService();
            var user = new Entity("systemuser", Row)
            {
                ["isdisabled"] = false,
                ["accessmode"] = new OptionSetValue(0),
            };
            FakeOrganizationService asCaller = new FakeOrganizationService().Answer("systemuser", user);
            var factory = new FakeOrganizationServiceFactory(system, asCaller);

            var hosts = Adapter<IHostRecords>("PlatformHostRecords", factory, system);
            Assert.True(hosts.FindUser(Row, Caller).IsActivePerson);
            Assert.Null(hosts.FindUser(Row, Caller));

            Assert.Empty(system.Queries);
            Assert.Equal(new Guid?[] { Caller }, factory.AskedFor);
            Assert.Equal(2, asCaller.Queries.Count);
            QueryExpression asked = asCaller.Queries[0];
            Assert.Equal("systemuser", asked.EntityName);
            Assert.Equal(1, asked.TopCount);
            Assert.Equal("and(systemuserid Equal Guid 0a000000-0000-4000-8000-00000000000a)", Text(asked.Criteria));
            Assert.Equal(new[] { "isdisabled", "applicationid", "accessmode" }, asked.ColumnSet.Columns);
        }

        [Theory]
        [InlineData(false, 0, false, true)]
        [InlineData(false, 5, false, true)]
        [InlineData(true, 0, false, false)]
        [InlineData(null, 0, false, false)]
        [InlineData(false, null, false, false)]
        [InlineData(false, 3, false, false)]
        [InlineData(false, 4, false, false)]
        [InlineData(false, 0, true, false)]
        public void what_the_platform_says_about_an_account_decides_whether_it_is_a_person(
            bool? disabled, int? accessMode, bool application, bool person)
        {
            var user = new Entity("systemuser", Row);
            if (disabled.HasValue)
            {
                user["isdisabled"] = disabled.Value;
            }

            if (accessMode.HasValue)
            {
                user["accessmode"] = new OptionSetValue(accessMode.Value);
            }

            if (application)
            {
                user["applicationid"] = Owner;
            }

            FakeOrganizationService service = new FakeOrganizationService().Answer("systemuser", user);
            var hosts = Adapter<IHostRecords>("PlatformHostRecords", new FakeOrganizationServiceFactory(service), service);
            Assert.Equal(person, hosts.FindUser(Row, Caller).IsActivePerson);
        }
    }
}
