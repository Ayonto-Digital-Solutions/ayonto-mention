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
        private static readonly Guid RecipientOfAll = new Guid("55555555-5555-4555-8555-555555555555");
        private static readonly Guid ActorOfAll = new Guid("11111111-1111-4111-8111-111111111111");

        // What a case can let fail, by its name there: the call, and whether it is one from
        // before the share was given (true), from after it (false) or either (null).
        private static readonly Dictionary<string, KeyValuePair<string, bool?>> Refusals =
            new Dictionary<string, KeyValuePair<string, bool?>>(StringComparer.Ordinal)
            {
                { "askSettings", Call("rows.query by key s|") },
                { "askRecord", Call(FakeDelivery.AskRecord) },
                { "askRecipient", Call(FakeDelivery.AskPerson + " " + RecipientOfAll.ToString("D")) },
                { "askRead", Call(FakeDelivery.AskAccess + " " + RecipientOfAll.ToString("D"), true) },
                { "askMayShare", Call(FakeDelivery.AskAccess + " " + ActorOfAll.ToString("D")) },
                { "askOwnShare", Call(FakeDelivery.AskShare, true) },
                { "askEffect", Call(FakeDelivery.AskAccess + " " + RecipientOfAll.ToString("D"), false) },
                { "askShare", Call(FakeDelivery.AskShare, false) },
                { "askQueue", Call(FakeDelivery.AskQueue) },
                { "askAddress", Call(FakeDelivery.AskAddress) },
                { "askTeamsTable", Call(FakeDelivery.AskHasTable) },
                { "askActivity", Call(FakeDelivery.AskActivity) },
                { "grantRead", Call(FakeDelivery.Grant) },
                { "revokeRead", Call(FakeDelivery.TakeBack) },
                { "notify", Call(FakeDelivery.Send) },
                { "createEmail", Call(FakeDelivery.CreateMail) },
                { "sendEmail", Call(FakeDelivery.SendMail) },
                { "deleteEmail", Call(FakeDelivery.DeleteMail) },
                { "createTeamsMessage", Call(FakeDelivery.Create) },
            };

        // The three writes, told apart by what they name.
        private static readonly string[] Writes = { "writeGranted", "writeSending", "writeEnd" };

        // A call without an answer that has done nothing so far, and one that has worked.
        private static readonly Dictionary<string, string> Unanswered = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            { "grantReadUnanswered", FakeDelivery.Grant },
            { "createEmailUnanswered", FakeDelivery.CreateMail },
            { "sendEmailUnanswered", FakeDelivery.SendMail },
            { "notifyUnanswered", FakeDelivery.Send },
            { "createTeamsMessageUnanswered", FakeDelivery.Create },
        };

        private const string WorksUnanswered = "grantReadUnansweredButShared";

        public static IEnumerable<object[]> Runs()
        {
            return Cases().Select(item => new object[] { item["name"].AsString() });
        }

        [Fact]
        public void every_run_of_the_file_is_one_of_these()
        {
            Assert.Equal(117, Cases().Count());
            Assert.Equal(162, TestData.DeliveryCases["cases"].Items.Count);
        }

        [Theory]
        [MemberData(nameof(Runs))]
        public void a_run_does_what_the_case_says(string name)
        {
            TestJson given = Cases().Single(item => item["name"].AsString() == name);
            var fails = new HashSet<string>(given["fails"].Strings(), StringComparer.Ordinal);
            Assert.All(fails, fail => Assert.True(
                Refusals.ContainsKey(fail) || Writes.Contains(fail) || Unanswered.ContainsKey(fail) || fail == WorksUnanswered,
                "nobody lets " + fail + " fail"));

            List<string> expected = Expected(given);
            int changes = given["changed"].Items.Count;
            List<string> done = Run(given, fails, changes);
            foreach (string write in Writes.Where(fails.Contains))
            {
                // What a write that failed had named shows when it does not fail: until then
                // both runs are the same.
                int at = expected.FindIndex(line => WriteOf(line) == write);
                Assert.Equal(DeliveryWorld.FailedWrite, done[at]);
                done[at] = Run(given, new HashSet<string>(fails.Where(fail => fail != write), StringComparer.Ordinal), changes)[at];
            }

            for (int change = 0; change < changes; change++)
            {
                // The same for a write that met a conflict: without this change it goes through.
                int at = Enumerable.Range(0, expected.Count).Where(line => WriteOf(expected[line]) == "writeEnd").ElementAt(change);
                Assert.Equal(DeliveryWorld.FailedWrite, done[at]);
                done[at] = Run(given, fails, change)[at];
            }

            Assert.Equal(expected, done);
        }

        /// <summary>The run of the case, with the first of what somebody else writes in between.</summary>
        private static List<string> Run(TestJson given, HashSet<string> fails, int changes)
        {
            var world = new DeliveryWorld(given["now"].AsString());
            Prepare(world, given);
            List<string> writes = Expected(given).Select(WriteOf).Where(write => write != null).ToList();
            int written = 0;
            int ends = 0;
            world.BeforeWrite = row =>
            {
                if (written < writes.Count && writes[written] == "writeEnd" && ends++ < changes)
                {
                    TestJson change = given["changed"].Items[ends - 1];
                    foreach (KeyValuePair<string, TestJson> status in change["statuses"].Members)
                    {
                        row.Values[DeliverySpecs.StatusColumns.Single(column => column.Key == status.Key).Value] =
                            DeliveryWorld.Status(status.Key, status.Value.AsString());
                    }

                    row.Values[TextColumns.Data] = change["data"].ToCompact();
                    DeliveryWorld.Written(row);
                }
            };
            world.Platform.FailWhen = call =>
            {
                if (call.StartsWith("rows.update", StringComparison.Ordinal))
                {
                    // One write more than expected is no write of the case, and nothing lets it fail.
                    string write = written < writes.Count ? writes[written] : null;
                    written++;
                    return write != null && fails.Contains(write);
                }

                bool beforeGrant = !world.Delivery.Deeds.Contains("grantRead");
                return fails.Where(Refusals.ContainsKey).Select(fail => Refusals[fail]).Any(fail =>
                    call.StartsWith(fail.Key, StringComparison.Ordinal) && (!fail.Value.HasValue || fail.Value.Value == beforeGrant));
            };
            world.Delivery.Unanswered = call =>
                fails.Where(Unanswered.ContainsKey).Any(fail => call.StartsWith(Unanswered[fail], StringComparison.Ordinal));
            world.Delivery.FailsAfterwards = call =>
                fails.Contains(WorksUnanswered) && call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal);

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(StepSpecs.Delivery, report.Step);

            // The id of a row is the platform's to give. The case names the one it has there.
            string id = world.MentionId.ToString("D");
            return world.Done().Select(line => line.Replace(id, given["mention"]["mentionId"].AsString())).ToList();
        }

        private static KeyValuePair<string, bool?> Call(string begins, bool? beforeTheShare = null)
        {
            return new KeyValuePair<string, bool?>(begins, beforeTheShare);
        }

        /// <summary>Which of the three writes a line is, or null if it is none.</summary>
        private static string WriteOf(string line)
        {
            if (!line.StartsWith("write ", StringComparison.Ordinal))
            {
                return null;
            }

            return line == "write share=granted" ? "writeGranted" : line == "write email=sending" ? "writeSending" : "writeEnd";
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
                            deed.Has("data") ? deed["data"].ToCompact() : null,
                            deed.Has("ifUnchanged") && deed["ifUnchanged"].AsBool()));
                        break;
                    case "notify":
                        expected.Add(DeliveryWorld.NotifyLine(
                            deed["title"].AsString(),
                            deed["body"].AsString(),
                            deed["link"].AsString(),
                            deed["actionText"].AsString(),
                            deed["ttlSeconds"].AsInt()));
                        break;
                    case "createEmail":
                        expected.Add(what + " " + string.Join(
                            " | ",
                            deed["activityId"].AsString(),
                            deed["fromQueueId"].AsString(),
                            RecipientOfAll.ToString("D"),
                            deed["subject"].AsString(),
                            deed["html"].AsString()));
                        break;
                    case "sendEmail":
                    case "deleteEmail":
                        expected.Add(what + " " + deed["activityId"].AsString());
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

            foreach (string queue in environment["queues"].Strings())
            {
                delivery.Queues.Add(new Guid(queue));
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
            Assert.Equal(ActorOfAll, actor);
            Assert.Equal(RecipientOfAll, recipient);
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
                delivery.Addresses[recipient] = person["hasAddress"].AsBool() ? "dana.winter@example.com" : null;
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

            FakeRow row = world.Mention(
                mention["table"].AsString(),
                recordId,
                mention["field"].AsString(),
                actor,
                recipient,
                mention["episode"].AsInt(),
                mention["eventId"].AsString(),
                mention["statuses"].Members.ToDictionary(status => status.Key, status => status.Value.AsString()),
                mention["genuine"].AsBool());
            row.Values[TextColumns.DeliveryRequestedOn] = DeliveryWorld.Time(mention["requestedOn"].AsString());
            row.Values[TextColumns.Data] = mention["data"].ToCompact();
            world.MentionId = row.Id;
            if (!given["activity"].IsNull)
            {
                delivery.Activities[row.Id] = given["activity"].AsInt();
            }
        }

        private static IEnumerable<TestJson> Cases()
        {
            return TestData.DeliveryCases["cases"].Items.Where(item => item["rule"].AsString() == "runs");
        }
    }
}
