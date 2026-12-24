using System;
using System.Collections.Generic;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Whole runs of the step `delivery` against the cases of
    /// `testvectors/mention-delivery.json` (contract §10.2): everything the step does, in
    /// its order, and nothing else.
    /// </summary>
    public sealed class DeliveryRunTests
    {
        // What a case can let fail, by its name there: the call, and whether it is one from
        // before the share was given (true), from after it (false) or either (null).
        private static readonly Dictionary<string, KeyValuePair<string, bool?>> Failures =
            new Dictionary<string, KeyValuePair<string, bool?>>(StringComparer.Ordinal)
            {
                { "askRecord", new KeyValuePair<string, bool?>(FakeDelivery.AskRecord, null) },
                { "askRead", new KeyValuePair<string, bool?>(FakeDelivery.AskAccess, true) },
                { "askEffect", new KeyValuePair<string, bool?>(FakeDelivery.AskAccess, false) },
                { "askOwnShare", new KeyValuePair<string, bool?>(FakeDelivery.AskShare, true) },
                { "askShare", new KeyValuePair<string, bool?>(FakeDelivery.AskShare, false) },
                { "askAddress", new KeyValuePair<string, bool?>(FakeDelivery.AskAddress, null) },
                { "askTeamsTable", new KeyValuePair<string, bool?>(FakeDelivery.AskHasTable, null) },
                { "grantRead", new KeyValuePair<string, bool?>(FakeDelivery.Grant, null) },
                { "revokeRead", new KeyValuePair<string, bool?>(FakeDelivery.TakeBack, null) },
                { "notify", new KeyValuePair<string, bool?>(FakeDelivery.Send, null) },
                { "createTeamsMessage", new KeyValuePair<string, bool?>(FakeDelivery.Create, null) },
            };

        private static readonly string[] Others = { "writeGranted", "writeEnd", "grantReadButShared" };

        public static IEnumerable<object[]> Runs()
        {
            return Cases().Where(item => !WaitsForTheEmail(item)).Select(item => new object[] { item["name"].AsString() });
        }

        [Theory]
        [MemberData(nameof(Runs))]
        public void a_run_does_what_the_case_says(string name)
        {
            TestJson given = Cases().Single(item => item["name"].AsString() == name);
            var fails = new HashSet<string>(given["fails"].Strings(), StringComparer.Ordinal);
            Assert.All(fails, fail => Assert.True(Failures.ContainsKey(fail) || Others.Contains(fail), "nobody lets " + fail + " fail"));

            List<string> expected = Expected(given);
            List<string> done = Run(given, fails);
            foreach (string write in new[] { "writeGranted", "writeEnd" }.Where(fails.Contains))
            {
                // What a write that failed had named shows when it does not fail: until then
                // both runs are the same.
                int at = write == "writeEnd" ? expected.Count - 1 : 0;
                Assert.Equal(DeliveryWorld.FailedWrite, done[at]);
                done[at] = Run(given, new HashSet<string>(fails.Where(fail => fail != write), StringComparer.Ordinal))[at];
            }

            Assert.Equal(expected, done);
        }

        private static List<string> Run(TestJson given, HashSet<string> fails)
        {
            var world = new DeliveryWorld(given["now"].AsString());
            Prepare(world, given);
            bool grants = given["expected"]["does"].Items.Any(deed => deed["do"].AsString() == "write" && !deed.Has("data"));
            int writes = 0;
            world.Platform.FailWhen = call =>
            {
                if (call.StartsWith("rows.update", StringComparison.Ordinal))
                {
                    writes++;
                    return fails.Contains(grants && writes == 1 ? "writeGranted" : "writeEnd");
                }

                bool beforeGrant = !world.Delivery.Deeds.Contains("grantRead");
                return fails.Where(Failures.ContainsKey).Select(fail => Failures[fail]).Any(fail =>
                    call.StartsWith(fail.Key, StringComparison.Ordinal) && (!fail.Value.HasValue || fail.Value.Value == beforeGrant));
            };
            world.Delivery.FailsAfterwards = call =>
                fails.Contains("grantReadButShared") && call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal);

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(StepSpecs.Delivery, report.Step);
            return world.Done();
        }

        /// <summary>What the case expects, in the words <see cref="DeliveryWorld.Done"/> uses.</summary>
        private static List<string> Expected(TestJson given)
        {
            var expected = new List<string>();
            foreach (TestJson deed in given["expected"]["does"].Items)
            {
                string what = deed["do"].AsString();
                switch (what)
                {
                    case "write":
                        expected.Add(DeliveryWorld.WriteLine(
                            deed["statuses"].Members.Select(status => status.Key + "=" + status.Value.AsString()),
                            deed.Has("data") ? deed["data"].ToCompact() : null));
                        break;
                    case "notify":
                        expected.Add(DeliveryWorld.NotifyLine(
                            deed["title"].AsString(),
                            deed["body"].AsString(),
                            deed["link"].AsString(),
                            deed["actionText"].AsString(),
                            deed["ttlSeconds"].AsInt()));
                        break;
                    case "createTeamsMessage":
                        expected.Add(what + " " + string.Join(" | ", deed["columns"].Members.Select(column => column.Key + "=" + column.Value.AsString())));
                        break;
                    default:
                        expected.Add(what);
                        break;
                }
            }

            return expected;
        }

        private static void Prepare(DeliveryWorld world, TestJson given)
        {
            FakeDelivery delivery = world.Delivery;
            TestJson environment = given["environment"];
            delivery.Address = environment["webApplication"].AsString();
            delivery.Language = environment["baseLanguageId"].AsInt();
            if (environment["teamsInstalled"].AsBool())
            {
                delivery.OtherTables.Add(DeliverySpecs.TeamsTable);
            }

            delivery.NotificationId = new Guid(given["creates"]["notificationId"].AsString());

            DeliveryTable table = delivery.AddTable(given["table"]["logicalName"].AsString(), null, null, null);
            table.TableLabels = DeliveryTextsTests.Labels(given["table"]);
            table.ColumnLabels = DeliveryTextsTests.Labels(given["field"]);

            if (!given["settings"].IsNull)
            {
                world.Settings(
                    given["mention"].IsNull ? TextWorld.Table : given["mention"]["table"].AsString(),
                    given["mention"].IsNull ? TextWorld.Field : given["mention"]["field"].AsString(),
                    given["settings"].Kind == TestJsonKind.String ? given["settings"].AsString() : given["settings"].ToCompact());
            }

            if (given["mention"].IsNull)
            {
                world.MentionId = new Guid("12121212-1212-4212-8212-121212121212");
                return;
            }

            TestJson mention = given["mention"];
            var actor = new Guid(mention["actorUserId"].AsString());
            var recipient = new Guid(mention["recipientUserId"].AsString());
            string recordId = mention["recordId"].AsString();
            if (!given["record"].IsNull)
            {
                delivery.AddRecord(mention["table"].AsString(), recordId, given["record"]["name"].IsNull ? null : given["record"]["name"].AsString());
            }

            // Whoever mentions somebody can read the record: `mention.register` asks for that.
            delivery.People[actor] = new DeliveryPerson(given["actor"]["name"].AsString(), false);
            delivery.Readers.Add(actor);
            if (given["actor"]["mayShare"].AsBool())
            {
                delivery.Sharers.Add(actor);
            }

            TestJson person = given["recipient"];
            if (!person.IsNull)
            {
                delivery.People[recipient] = new DeliveryPerson("Dana Winter", !person["active"].AsBool());
                delivery.Languages[recipient] = DeliveryTextsTests.Number(person["languageId"]);
                switch (person["reads"].AsString())
                {
                    case "already":
                        delivery.Readers.Add(recipient);
                        break;
                    case "whenShared":
                        delivery.WithRole.Add(recipient);
                        break;
                    default:
                        Assert.Equal("never", person["reads"].AsString());
                        break;
                }

                if (person["ownShare"].AsString() != "none")
                {
                    delivery.Shared(mention["table"].AsString(), recordId, recipient).Add(person["ownShare"].AsString());
                }

                if (person["sharedMeanwhile"].AsBool())
                {
                    world.BeforeCall = call =>
                    {
                        if (call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal))
                        {
                            delivery.Shared(mention["table"].AsString(), recordId, recipient).Add(ShareRights.Write);
                        }
                    };
                }
            }

            world.MentionId = world.Mention(
                mention["table"].AsString(),
                recordId,
                mention["field"].AsString(),
                actor,
                recipient,
                mention["episode"].AsInt(),
                mention["eventId"].AsString(),
                mention["statuses"].Members.ToDictionary(status => status.Key, status => status.Value.AsString()),
                mention["genuine"].AsBool()).Id;
        }

        /// <summary>The e-mail follows with the next state of the contract; until then its cases are counted, not run.</summary>
        internal static bool WaitsForTheEmail(TestJson item)
        {
            return !item["mention"].IsNull
                && item["mention"]["statuses"]["email"].AsString() == "pending"
                && item["expected"]["does"].Items.Any(deed =>
                    deed["do"].AsString() == "createEmail"
                    || (deed.Has("data")
                        && deed["data"]["delivery"].Has("email")
                        && !IsCommon(deed["data"]["delivery"]["email"])));
        }

        [Fact]
        public void only_runs_that_send_an_e_mail_are_left_out()
        {
            Assert.Equal(63, Cases().Count());
            Assert.All(
                Cases().Where(WaitsForTheEmail),
                item => Assert.Equal("pending", item["mention"]["statuses"]["email"].AsString()));
        }

        private static bool IsCommon(TestJson email)
        {
            return email.Has("code")
                && new[] { DeliverySpecs.MentionsDisabled, DeliverySpecs.ChannelDisabled, DeliverySpecs.RecordGone, DeliverySpecs.RecipientInvalid }
                    .Contains(email["code"].AsString());
        }

        private static IEnumerable<TestJson> Cases()
        {
            return TestData.DeliveryCases["cases"].Items.Where(item => item["rule"].AsString() == "runs");
        }
    }
}
