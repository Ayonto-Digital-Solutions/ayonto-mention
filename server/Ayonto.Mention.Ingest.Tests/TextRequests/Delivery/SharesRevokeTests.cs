using System;
using System.Collections.Generic;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// `shares.revoke` (contract §6.8.12): the four scenarios of
    /// `testvectors/text-protocol-m2.json` that reach out of the tool table, and what they
    /// cannot say about the calls in between.
    /// </summary>
    public sealed class SharesRevokeTests
    {
        private const string Kind = "shares.revoke";

        public static IEnumerable<object[]> Scenarios()
        {
            return All().Select(scenario => new object[] { scenario["id"].AsString() });
        }

        [Fact]
        public void these_are_the_scenarios_of_the_request()
        {
            Assert.Equal(
                new[] { "shares-revoke", "shares-revoke-running", "shares-revoke-nothing-left", "shares-revoke-admin-required" },
                All().Select(scenario => scenario["id"].AsString()));
        }

        [Theory]
        [MemberData(nameof(Scenarios))]
        public void scenario(string id)
        {
            TestJson scenario = All().Single(one => one["id"].AsString() == id);
            TestJson expect = scenario["expect"];
            Guid caller = new Guid(scenario["caller"]["userId"].AsString());
            DeliveryWorld world = Arrange(scenario);
            FakePlatform platform = world.Platform;
            Dictionary<string, RowValues> before = platform.Rows.ToDictionary(row => row.Key, row => row.Values.Copy());

            TextAnswer answer = world.Send(caller);
            if (expect["outcome"].AsString() == "done")
            {
                answer.AssertDone();
                Assert.True(TestJson.SameContent(expect["result"], answer.Result), "result: " + answer.ResultText);
            }
            else
            {
                Assert.Equal("rejected", expect["outcome"].AsString());
                answer.AssertRejected(expect["code"].AsString());
                Assert.Null(answer.ResultText);
            }

            // Every row that changed, every column of it, and nothing else.
            Assert.Equal(
                After(scenario).OrderBy(line => line, StringComparer.Ordinal),
                before.SelectMany(row => Changes(row.Key, row.Value, platform.RowByKey(row.Key))).OrderBy(line => line, StringComparer.Ordinal));
            Assert.Equal(before.Count + 1, platform.Rows.Count);

            // Every share that was taken back, in the order of the keys, and no other deed.
            Assert.Equal(TakenBack(scenario), world.Delivery.Revoked);
            Assert.All(world.Delivery.Deeds, deed => Assert.Equal("revokeRead", deed));
            foreach (TestJson share in Items(scenario["before"], "shares"))
            {
                bool gone = TakenBack(scenario).Contains(Name(share));
                Assert.Equal(gone ? new List<string>() : share["rights"].Strings(), SharedIn(world, share).ToList());
            }
        }

        [Fact]
        public void the_next_call_goes_on_where_the_last_one_ended()
        {
            DeliveryWorld world = Arrange(All().Single(one => one["id"].AsString() == "shares-revoke-running"));
            world.Send(TextWorld.Admin).AssertDone();
            TextAnswer second = world.Send(TextWorld.Admin);
            Assert.True(TestJson.SameContent(TestJson.Parse("{\"state\":\"done\",\"revoked\":1,\"kept\":0}"), second.Result), second.ResultText);
            Assert.Equal(51, world.Delivery.Deeds.Count);
        }

        /// <summary>
        /// Inside the transaction a failed call is the end of the request. So nobody asks
        /// for the share of a record or with a person before it is certain that both exist,
        /// and the metadata of a table is asked for once.
        /// </summary>
        [Fact]
        public void nothing_is_asked_about_a_share_that_cannot_be_there()
        {
            foreach (string gone in new[] { "table", "record", "person", "organization" })
            {
                DeliveryWorld world = Granted();
                if (gone == "table")
                {
                    world.Delivery.Tables.Clear();
                }
                else if (gone == "record")
                {
                    world.Delivery.RemoveRecord(TextWorld.Table, TextWorld.RecordId);
                }
                else if (gone == "person")
                {
                    world.Delivery.People.Remove(DeliveryWorld.Recipient);
                }
                else
                {
                    world.Delivery.Tables[TextWorld.Table].Ownership = "OrganizationOwned";
                }

                world.RevokeShares().AssertDone();
                Assert.Equal("revoked", world.StatusOf(DeliverySpecs.Share));
                Assert.Empty(world.Delivery.Deeds);
                Assert.DoesNotContain(world.Platform.AllCalls, call => call.StartsWith(FakeDelivery.AskShare, StringComparison.Ordinal));
            }

            DeliveryWorld several = Arrange(All().Single(one => one["id"].AsString() == "shares-revoke-running"));
            several.Send(TextWorld.Admin).AssertDone();
            Assert.Single(several.Platform.AllCalls, call => call.StartsWith(FakeDelivery.AskTable, StringComparison.Ordinal));
        }

        /// <summary>A row somebody has made himself is no mention, whatever it says about a share.</summary>
        [Fact]
        public void a_planted_row_takes_no_share_back()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.InApp);
            FakeRow planted = world.Mention(
                TextWorld.Table,
                TextWorld.RecordId,
                TextWorld.Field,
                DeliveryWorld.Actor,
                DeliveryWorld.Recipient,
                2,
                Guid.NewGuid().ToString("D"),
                new Dictionary<string, string> { { "share", "granted" }, { "inApp", "delivered" }, { "email", "notrequested" }, { "teams", "notrequested" } },
                genuine: false);
            world.RecipientShare.Add(ShareRights.Read);
            TextAnswer answer = world.RevokeShares();
            answer.AssertDone();
            Assert.True(TestJson.SameContent(TestJson.Parse("{\"state\":\"done\",\"revoked\":0,\"kept\":0}"), answer.Result), answer.ResultText);
            Assert.Equal(new[] { ShareRights.Read }, world.RecipientShare);
            Assert.Equal(ShareStatuses.Granted, planted.Values.Number(TextColumns.ShareStatus));
        }

        /// <summary>Somebody who left has kept what he was given until this request takes it back.</summary>
        [Fact]
        public void a_disabled_person_loses_the_share_as_well()
        {
            DeliveryWorld world = Granted();
            world.Delivery.People[DeliveryWorld.Recipient] = new DeliveryPerson("Dana Winter", true);
            world.RevokeShares().AssertDone();
            Assert.Empty(world.RecipientShare);
            Assert.Equal("revoked", world.StatusOf(DeliverySpecs.Share));
        }

        /// <summary>
        /// It is the rows that are compared. That a share taken back comes back as well is
        /// for the transaction of the platform to do, and the model of it has no shares.
        /// </summary>
        [Fact]
        public void a_call_that_fails_leaves_every_row_as_it_was()
        {
            int calls = Failing(Granted(), int.MaxValue);
            Assert.True(calls >= 6, "a request with only " + calls + " calls");
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = Granted();
                string before = world.Platform.Fingerprint();
                int failing = at;
                Assert.Throws<FakeRequestError>(() => { Failing(world, failing); });
                Assert.Equal(before, world.Platform.Fingerprint());
            }
        }

        /// <summary>Sends the request with this call failing, and says how many there were.</summary>
        private static int Failing(DeliveryWorld world, int at)
        {
            int number = 0;
            world.Platform.BeforeCall = null;
            world.Platform.AddUser(TextWorld.Admin, admin: true);
            world.Platform.FailWhen = call => number++ == at;
            world.Ask(TextWorld.Admin);
            return number;
        }

        /// <summary>A mention that has given its share, and the share.</summary>
        private static DeliveryWorld Granted()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.InApp);
            world.Row[TextColumns.ShareStatus] = ShareStatuses.Granted;
            world.RecipientShare.Add(ShareRights.Read);
            return world;
        }

        private static IEnumerable<TestJson> All()
        {
            return TestData.ScenariosOfM2["scenarios"].Items.Where(scenario => scenario["request"]["kind"].AsString() == Kind);
        }

        private static IEnumerable<TestJson> Items(TestJson of, string name)
        {
            return of.Has(name) && !of[name].IsNull ? of[name].Items : Enumerable.Empty<TestJson>();
        }

        private static DeliveryWorld Arrange(TestJson scenario)
        {
            var world = new DeliveryWorld(scenario["now"].AsString());
            world.Platform.BeforeCall = null;
            FakeDelivery delivery = world.Delivery;
            TestJson caller = scenario["caller"];
            world.Platform.AddUser(new Guid(caller["userId"].AsString()), admin: caller["admin"].AsBool());

            TestJson before = scenario["before"];
            foreach (TestJson row in before["rows"].Items)
            {
                var values = new RowValues();
                foreach (KeyValuePair<string, TestJson> column in row["columns"].Members)
                {
                    values[column.Key] = Value(column.Key, column.Value);
                }

                world.Platform.AddRow(
                    RowKinds.Mention,
                    row["key"].AsString(),
                    row["genuine"].AsBool() ? FakePlatform.SystemUserId : DeliveryWorld.Actor,
                    values);

                // Whatever a mention names is there, unless the scenario says that it is gone.
                string table = values.Text(TextColumns.RecordTable);
                if (!delivery.Tables.ContainsKey(table))
                {
                    delivery.AddTable(table, values.Text(TextColumns.SourceField), "Table", "Field");
                }

                delivery.AddRecord(table, values.Text(TextColumns.RecordId), DeliveryWorld.RecordName);
                delivery.People[new Guid(values.Text(TextColumns.RecipientUserId))] = new DeliveryPerson("Dana Winter", false);
            }

            foreach (TestJson share in Items(before, "shares"))
            {
                foreach (string right in share["rights"].Strings())
                {
                    SharedIn(world, share).Add(right);
                }
            }

            foreach (TestJson person in Items(before, "people"))
            {
                Assert.Equal("gone", person["is"].AsString());
                Assert.True(delivery.People.Remove(new Guid(person["userId"].AsString())));
            }

            foreach (TestJson gone in Items(before, "gone"))
            {
                if (gone["recordId"].IsNull)
                {
                    Assert.True(delivery.Tables.Remove(gone["table"].AsString()));
                }
                else
                {
                    delivery.RemoveRecord(gone["table"].AsString(), gone["recordId"].AsString());
                }
            }

            return world;
        }

        private static SortedSet<string> SharedIn(DeliveryWorld world, TestJson share)
        {
            return world.Delivery.Shared(share["table"].AsString(), share["recordId"].AsString(), new Guid(share["userId"].AsString()));
        }

        private static object Value(string column, TestJson value)
        {
            switch (column)
            {
                case TextColumns.Data:
                    return value.ToCompact();
                case TextColumns.EpisodeOpen:
                    return value.AsBool();
                case TextColumns.DeliveryRequestedOn:
                    return DeliveryWorld.Time(value.AsString());
                case TextColumns.Episode:
                case TextColumns.ShareStatus:
                case TextColumns.InAppStatus:
                case TextColumns.EmailStatus:
                case TextColumns.TeamsStatus:
                    return value.AsInt();
                default:
                    return value.AsString();
            }
        }

        private static string Name(TestJson share)
        {
            return string.Join("|", share["table"].AsString(), share["recordId"].AsString(), share["userId"].AsString());
        }

        private static List<string> TakenBack(TestJson scenario)
        {
            return !scenario.Has("outside")
                ? new List<string>()
                : scenario["outside"]["sharesRevoked"].Items
                    .Select(share => Name(share))
                    .ToList();
        }

        private static IEnumerable<string> After(TestJson scenario)
        {
            return Items(scenario, "after").SelectMany(row => row["columns"].Members.Select(
                column => row["key"].AsString() + " " + column.Key + "=" + Value(column.Key, column.Value)));
        }

        private static IEnumerable<string> Changes(string key, RowValues before, FakeRow after)
        {
            if (after == null)
            {
                return new[] { key + " is gone" };
            }

            return before.Names.Union(after.Values.Names)
                .Where(name => !Equals(before[name], after.Values[name]))
                .Select(name => key + " " + name + "=" + after.Values[name]);
        }
    }
}
