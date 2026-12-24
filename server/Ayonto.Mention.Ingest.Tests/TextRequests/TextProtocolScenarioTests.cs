using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The shared scenarios (contract §6.13): `testvectors/text-protocol.json` and what
    /// milestone 2 adds to it, `text-protocol-m2.json`, describe requests with the state
    /// before them and what is expected. The tests of the control run the same files
    /// against their fake of the Web API; here each scenario is set up in the model of the
    /// organization service, sent to the plug-in, and its row or its error compared.
    /// Neither side can drift without one of the two runs showing it.
    ///
    /// The runner takes every scenario that names this fake, except those of the first
    /// file the second one replaces. The few it leaves to the tests of the delivery stand
    /// here by name, and a test demands that no other is left out.
    /// </summary>
    public sealed class TextProtocolScenarioTests
    {
        private const string ThisFake = "organizationService";
        private const string OtherFake = "webApi";
        private const string CreatedOn = "createdon";

        // What only the fake of the Web API can show: a disturbance of the transport, a
        // request the control does not send, and the reading again within a session.
        private static readonly string[] OnlyTheOtherShows = { "transport", "follows", "session" };

        // Who runs a scenario chooses the id of the request.
        private static readonly Guid RequestId = new Guid("0f000000-0000-4000-8000-00000000f00d");
        private static readonly Guid SomebodyElse = new Guid("0e000000-0000-4000-8000-00000000e15e");

        private static readonly Regex AnyId = new Regex(
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
            RegexOptions.CultureInvariant);

        // What takes back shares reaches out of the tool table, through the accesses of the
        // delivery. Its tests have a model of those and run these.
        private static readonly string[] LeftToTheDelivery =
        {
            "shares-revoke",
            "shares-revoke-running",
            "shares-revoke-nothing-left",
            "shares-revoke-admin-required",
        };

        private static TestJson Format
        {
            get { return TestData.InstalledContract["fakes"]["scenarioFormat"]; }
        }

        /// <summary>What the format has in the file of milestone 2 on top.</summary>
        private static TestJson AddedFormat
        {
            get { return Format["addedInM2"]; }
        }

        public static IEnumerable<object[]> ScenariosOfThisFake()
        {
            foreach (TestJson scenario in ScenariosThatHold())
            {
                string id = scenario["id"].AsString();
                if (scenario["runs"].Strings().Contains(ThisFake) && Array.IndexOf(LeftToTheDelivery, id) < 0)
                {
                    yield return new object[] { id };
                }
            }
        }

        /// <summary>Those of the first file that are not replaced, then those of the second.</summary>
        private static IEnumerable<TestJson> ScenariosThatHold()
        {
            var replaced = new HashSet<string>(StringComparer.Ordinal);
            foreach (TestJson item in TestData.ScenariosOfM2["replaces"].Items)
            {
                replaced.Add(item["id"].AsString());
            }

            foreach (TestJson scenario in TestData.Scenarios["scenarios"].Items)
            {
                if (!replaced.Contains(scenario["id"].AsString()))
                {
                    yield return scenario;
                }
            }

            foreach (TestJson scenario in TestData.ScenariosOfM2["scenarios"].Items)
            {
                yield return scenario;
            }
        }

        private static bool IsOfM2(string id)
        {
            foreach (TestJson scenario in TestData.ScenariosOfM2["scenarios"].Items)
            {
                if (scenario["id"].AsString() == id)
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>
        /// A scenario is left to the delivery for one reason only: it takes back shares. No
        /// other may stand on that list, and none of these may be missing.
        /// </summary>
        [Fact]
        public void what_is_left_to_the_delivery_reaches_out_of_the_table_and_nothing_else_does()
        {
            var reachOut = new List<string>();
            foreach (TestJson scenario in ScenariosThatHold())
            {
                TestJson before = scenario["before"];
                if (scenario["request"]["kind"].AsString() == "shares.revoke"
                    || (scenario.Has("outside") && scenario["outside"].Has("sharesRevoked"))
                    || before.Has("shares")
                    || before.Has("gone"))
                {
                    reachOut.Add(scenario["id"].AsString());
                }
            }

            Assert.Equal(LeftToTheDelivery, reachOut);
        }

        /// <summary>A replaced scenario is one of the first file, and what replaces it has its id and differs in what is expected alone.</summary>
        [Fact]
        public void every_replaced_scenario_has_its_successor()
        {
            var first = new Dictionary<string, TestJson>(StringComparer.Ordinal);
            foreach (TestJson scenario in TestData.Scenarios["scenarios"].Items)
            {
                first.Add(scenario["id"].AsString(), scenario);
            }

            var second = new Dictionary<string, TestJson>(StringComparer.Ordinal);
            foreach (TestJson scenario in TestData.ScenariosOfM2["scenarios"].Items)
            {
                second.Add(scenario["id"].AsString(), scenario);
            }

            var replaced = new HashSet<string>(StringComparer.Ordinal);
            foreach (TestJson item in TestData.ScenariosOfM2["replaces"].Items)
            {
                AssertExactFields("what the file replaces", item, AddedFormat["replaces"].Strings());
                string id = item["id"].AsString();
                Assert.True(replaced.Add(id), id + " is replaced twice");
                Assert.True(first.ContainsKey(id), id + " is no scenario of the first file");
                Assert.True(second.ContainsKey(id), id + " is replaced by nothing");
                foreach (string same in new[] { "now", "caller", "request", "before" })
                {
                    Assert.True(TestJson.SameContent(first[id][same], second[id][same]), id + " starts from something else: " + same);
                }
            }

            Assert.NotEmpty(replaced);
            foreach (string id in second.Keys)
            {
                Assert.True(replaced.Contains(id) == first.ContainsKey(id), id + " stands in both files and is not named as replaced");
            }
        }

        [Fact]
        public void no_scenario_of_the_files_is_left_out()
        {
            var here = new HashSet<string>(StringComparer.Ordinal);
            foreach (object[] scenario in ScenariosOfThisFake())
            {
                Assert.True(here.Add((string)scenario[0]), "two scenarios share the id " + scenario[0]);
            }

            foreach (TestJson file in new[] { TestData.Scenarios, TestData.ScenariosOfM2 })
            {
                bool ofM2 = ReferenceEquals(file, TestData.ScenariosOfM2);
                Assert.Equal(TestData.Contract["contract"].AsString(), file["contract"].AsString());
                Assert.Equal(TextRules.SchemaVersion, file["schemaVersion"].AsInt());
                AssertExactFields("the file", file, (ofM2 ? AddedFormat : Format)["file"].Strings());
                foreach (TestJson item in file["leftOut"].Items)
                {
                    AssertExactFields("what the file leaves out", item, Format["leftOut"].Strings());
                }
            }

            foreach (string field in OnlyTheOtherShows)
            {
                Assert.Contains(field, Format["scenarioOptional"].Strings());
            }

            int inFiles = 0;
            foreach (TestJson scenario in ScenariosThatHold())
            {
                inFiles++;
                string id = scenario["id"].AsString();
                bool ofM2 = IsOfM2(id);
                var none = new List<string>();
                var known = new List<string>(Format["scenario"].Strings());
                known.AddRange(Format["scenarioOptional"].Strings());
                known.AddRange(ofM2 ? AddedFormat["scenarioOptional"].Strings() : none);
                AssertOnlyKnownFields(id, scenario, known);
                foreach (string field in Format["scenario"].Strings())
                {
                    Assert.True(scenario.Has(field), id + " lacks " + field);
                }

                // No part of a scenario carries a field the contract does not list, and
                // none lacks one: what this runner does not read, nobody wrote for it.
                TestJson before = scenario["before"];
                AssertExactFields(
                    id + ", caller",
                    scenario["caller"],
                    Format["caller"].Strings(),
                    ofM2 ? AddedFormat["callerOptional"].Strings() : none);
                AssertExactFields(id + ", request", scenario["request"], Format["request"].Strings());
                AssertExactFields(
                    id + ", before",
                    before,
                    Format["before"].Strings(),
                    ofM2 ? AddedFormat["beforeOptional"].Strings() : none);
                foreach (TestJson person in People(before))
                {
                    AssertExactFields(id + ", a person before", person, AddedFormat["person"].Strings());
                    Assert.Contains(person["is"].AsString(), AddedFormat["personIs"].Strings());
                }

                if (scenario.Has("outside"))
                {
                    AssertOnlyKnownFields(id + ", outside", scenario["outside"], AddedFormat["outside"].Strings());
                }

                if (!before["hostRecord"].IsNull)
                {
                    AssertExactFields(id + ", hostRecord", before["hostRecord"], Format["hostRecord"].Strings());
                }

                foreach (TestJson row in before["rows"].Items)
                {
                    AssertExactFields(id + ", a row before", row, Format["row"].Strings());
                }

                if (scenario.Has("after"))
                {
                    foreach (TestJson row in scenario["after"].Items)
                    {
                        AssertExactFields(id + ", a row after", row, Format["row"].Strings());
                    }
                }

                var expected = new List<string>(Format["expect"].Strings());
                if (scenario.Has("session"))
                {
                    expected.AddRange(Format["expectWithSession"].Strings());
                    AssertExactFields(id + ", session", scenario["session"], Format["session"].Strings());
                }

                AssertExactFields(id + ", expect", scenario["expect"], expected);

                List<string> runs = scenario["runs"].Strings();
                Assert.NotEmpty(runs);
                foreach (string fake in runs)
                {
                    Assert.Contains(fake, Format["runs"].Strings());
                    Assert.True(fake == ThisFake || fake == OtherFake, id + " names a fake nobody has: " + fake);
                }

                // Only what the other fake alone can show may pass this one by. Everything
                // else is run here.
                bool onlyTheOther = false;
                foreach (string field in OnlyTheOtherShows)
                {
                    onlyTheOther |= scenario.Has(field);
                }

                Assert.True(onlyTheOther != runs.Contains(ThisFake), id + " is run by the wrong fake");
                Assert.Equal(!onlyTheOther && Array.IndexOf(LeftToTheDelivery, id) < 0, here.Contains(id));

                string outcome = scenario["expect"]["outcome"].AsString();
                Assert.Contains(outcome, Format["outcomes"].Strings());
                if (!onlyTheOther)
                {
                    Assert.True(
                        outcome == "done" || outcome == "rejected" || outcome == "exception",
                        id + " ends in a way this fake cannot show: " + outcome);
                }
            }

            Assert.True(here.Count > 0 && here.Count <= inFiles);
        }

        [Theory]
        [MemberData(nameof(ScenariosOfThisFake))]
        public void scenario(string id)
        {
            TestJson scenario = Find(id);
            TestJson expect = scenario["expect"];
            string outcome = expect["outcome"].AsString();
            string code = expect["code"].IsNull ? null : expect["code"].AsString();
            string fault = scenario.Has("fault") ? scenario["fault"].AsString() : null;

            if (outcome == "exception")
            {
                // createRecord fails with the code, there is no row and no effect, and so
                // the scenario names no state after it.
                Assert.True(expect["result"].IsNull);
                Assert.False(scenario.Has("after"), "everything is rolled back; there is no state after it");
                AssertRefused(scenario, fault, code);
                return;
            }

            // What happens on the server and the state before does not show ends as an exception.
            Assert.True(fault == null, "a fault that does not end as an exception: " + fault);
            Assert.True(outcome == "done" || outcome == "rejected", "an outcome this fake cannot show: " + outcome);

            Stage stage = Arrange(scenario);
            FakePlatform platform = stage.Platform;
            RequestKindSpec kind = stage.Kind;
            Dictionary<Guid, FakeRow> rowsBefore = Snapshot(platform);
            string everythingBefore = platform.Fingerprint();

            Guid rowId = stage.Create();
            Assert.Equal(RequestId, rowId);
            var answer = new TextAnswer(rowId, platform.Retrieve(stage.CallerId, rowId));
            string everythingAfter = platform.Fingerprint();

            if (outcome == "done")
            {
                answer.AssertDone();
                Assert.True(
                    TestJson.SameContent(expect["result"], answer.Result),
                    "result: expected " + expect["result"].ToCompact() + ", got " + answer.ResultText);
            }
            else
            {
                answer.AssertRejected(code);
                if (expect["result"].Members.Count == 0)
                {
                    Assert.Null(answer.ResultText);
                }
                else
                {
                    Assert.True(
                        TestJson.SameContent(expect["result"], answer.Result),
                        "result: expected " + expect["result"].ToCompact() + ", got " + answer.ResultText);
                }

                AssertRejectionWrites(code, stage, rowsBefore);
            }

            foreach (string column in kind.OutputColumns)
            {
                TestJson expected = expect["outputColumns"][column];
                Assert.Equal(expected == null || expected.IsNull ? null : expected.AsString(), answer.Row[column]);
            }

            foreach (KeyValuePair<string, TestJson> column in expect["outputColumns"].Members)
            {
                Assert.Contains(column.Key, kind.OutputColumns);
            }

            // What is stored: the status, an expiry ten minutes on, no content, and a
            // result only where the kind stores one.
            FakeRow stored = platform.Row(rowId);
            Assert.Equal(stage.CallerId, stored.OwnerId);
            Assert.Equal(stage.Now.AddMinutes(TextLimits.RequestTtlMinutes), stored.Values.Time(TextColumns.ExpiresOn));
            foreach (string content in TextRules.RequestContentColumns)
            {
                Assert.False(stored.Values.Has(content), content + " stayed in the request row");
            }

            foreach (string column in kind.OutputColumns)
            {
                Assert.False(stored.Values.Has(column), column + " is stored in the request row");
            }

            if (kind.IsComputed)
            {
                Assert.False(stored.Values.Has(TextColumns.Result), "a computed result is stored");
            }

            // `after` is complete for rows: every row the request creates, changes or
            // deletes stands there. Of a row it names, the columns it names are compared.
            var named = new HashSet<string>(StringComparer.Ordinal);
            if (scenario.Has("after"))
            {
                foreach (TestJson row in scenario["after"].Items)
                {
                    string key = row["key"].AsString();
                    Assert.True(named.Add(key), "the state after names " + key + " twice");
                    Assert.True(key != stage.RequestKey, "the own request row is no part of the state after");
                    FakeRow found = platform.RowByKey(key);
                    if (row["columns"].IsNull)
                    {
                        Assert.True(row["genuine"].IsNull);
                        Assert.True(found == null, "a row is left under " + key);
                        continue;
                    }

                    Assert.True(found != null, "no row under " + key);
                    Assert.Equal(RowKindNamed(row["kind"].AsString()), found.Kind);
                    bool genuine = found.OwnerId == FakePlatform.SystemUserId && found.CreatedBy == FakePlatform.SystemUserId;
                    if (found.Kind != RowKinds.Request)
                    {
                        Assert.Equal(row["genuine"].AsBool(), genuine);
                    }

                    foreach (KeyValuePair<string, TestJson> column in row["columns"].Members)
                    {
                        AssertColumn(key, column.Key, column.Value, found.Values[column.Key]);
                    }

                    if (IsOfM2(id))
                    {
                        AssertNamesEveryChange(key, row["columns"], found, rowsBefore);
                    }
                }
            }

            AssertDeliveriesRequested(scenario, stage, rowsBefore, named);

            // A row the scenario does not name is as it was: not written, not removed,
            // and none has come.
            Func<string, bool> notNamed = key => key != stage.RequestKey && !named.Contains(key);
            Assert.Equal(Lines(everythingBefore, notNamed), Lines(everythingAfter, notNamed));
        }

        /// <summary>
        /// The deliveries the request asked for. At a registration `after` shows the row. The
        /// clean-up asks for one once more by a write that changes no value: `after` cannot
        /// show that, so `outside` names the mentions, and they have to be as they were.
        /// </summary>
        private static void AssertDeliveriesRequested(
            TestJson scenario,
            Stage stage,
            Dictionary<Guid, FakeRow> rowsBefore,
            HashSet<string> named)
        {
            var requested = new List<string>();
            foreach (Guid mention in stage.Platform.DeliveriesRequested)
            {
                requested.Add(stage.Platform.Row(mention).Key);
            }

            if (stage.Kind.Value == RequestKinds.MentionRegister)
            {
                TestJson result = scenario["expect"]["result"];
                bool created = result.Has("outcome") && result["outcome"].AsString() == "created";
                Assert.Equal(created ? 1 : 0, requested.Count);
                Assert.True(!created || named.Contains(requested[0]), "a delivery for a mention the state after does not name");
                return;
            }

            bool names = scenario.Has("outside") && scenario["outside"].Has("deliveriesRequested");
            Assert.Equal(names ? scenario["outside"]["deliveriesRequested"].Strings() : new List<string>(), requested);
            foreach (Guid mention in stage.Platform.DeliveriesRequested)
            {
                FakeRow now = stage.Platform.Row(mention);
                FakeRow before = rowsBefore[mention];
                Assert.True(named.Add(now.Key), now.Key + " stands in the state after although nothing of it changes");
                Assert.Equal(before.OwnerId, now.OwnerId);
                AssertSameValues(now.Key, before.Values, now.Values);
            }
        }

        private static void AssertSameValues(string key, RowValues before, RowValues now)
        {
            var columns = new HashSet<string>(before.Names, StringComparer.Ordinal);
            columns.UnionWith(now.Names);
            foreach (string column in columns)
            {
                Assert.True(Equals(before[column], now[column]), key + ": " + column + " changed");
            }
        }

        /// <summary>
        /// In the file of milestone 2 `after` names every column that changes, and no row
        /// that stays as it is (`addedInM2.after`). A row under the same key that was
        /// planted before is another row: of the new one every column is a change.
        /// </summary>
        private static void AssertNamesEveryChange(string key, TestJson named, FakeRow found, Dictionary<Guid, FakeRow> rowsBefore)
        {
            Assert.Equal("everyChangedColumn", AddedFormat["after"].AsString());
            FakeRow was;
            bool there = rowsBefore.TryGetValue(found.Id, out was);
            RowValues before = there ? was.Values : new RowValues();
            Assert.True(!there || was.Version != found.Version, key + " is named and was not written");

            var names = new HashSet<string>(before.Names, StringComparer.Ordinal);
            names.UnionWith(found.Values.Names);
            foreach (string name in names)
            {
                bool fixedByTheKey = name == TextColumns.Key || name == TextColumns.Name
                    || name == TextColumns.Kind || name == TextColumns.SchemaVersion;
                if (!fixedByTheKey && !Equals(before[name], found.Values[name]))
                {
                    Assert.True(named.Has(name), key + " " + name + " changed, and the scenario does not say so");
                }
            }
        }

        /// <summary>
        /// A request that ends as an exception: with the code, without a row and without
        /// an effect. `fault` says what happens on the server that the state before does
        /// not show; which service call fails and which row changes chooses who runs the
        /// scenario, so every one of them is tried.
        /// </summary>
        private static void AssertRefused(TestJson scenario, string fault, string code)
        {
            if (fault == null)
            {
                Arrange(scenario).AssertRefused(code);
                return;
            }

            TestJson named = Format["faults"][fault];
            Assert.True(named != null, "a fault the contract does not know: " + fault);
            Assert.Equal(named.AsString(), code);

            if (fault == "keyIndexInactive")
            {
                Stage stage = Arrange(scenario);
                stage.Platform.KeyIndexActive = false;
                stage.AssertRefused(code);
                return;
            }

            if (fault == "otherInitiatingUser")
            {
                Stage stage = Arrange(scenario);
                stage.Platform.AddUser(SomebodyElse);
                stage.InitiatedBy = SomebodyElse;
                stage.AssertRefused(code);
                return;
            }

            // Without the fault the request is worked on. Its service calls are the
            // places at which the fault can happen.
            Stage undisturbed = Arrange(scenario);
            undisturbed.Create();
            var calls = new List<string>(undisturbed.Platform.LastCalls);

            if (fault == "serviceCallFails")
            {
                Assert.NotEmpty(calls);
                for (int failing = 0; failing < calls.Count; failing++)
                {
                    Stage stage = Arrange(scenario);
                    int at = failing;
                    int seen = 0;
                    stage.Platform.FailWhen = call => seen++ == at;
                    stage.AssertRefused(code);
                    Assert.True(seen > at, "the call that was to fail was not made: " + calls[at]);
                }

                return;
            }

            if (fault == "rowChangedSinceRead")
            {
                // A request that only locks and creates has read no row it writes back. What
                // can get in its way is a row that is there in the meantime.
                int tried = 0;
                for (int index = 0; index < calls.Count; index++)
                {
                    string call = calls[index];
                    string read = KeyOfCheckedWrite(call);
                    if (read != null)
                    {
                        // Another request writes the row after this one has read it and
                        // before this one writes it.
                        tried++;
                        AssertLosesTo(scenario, code, index, call, stage =>
                        {
                            FakeRow row = stage.Platform.RowByKey(read);
                            if (row == null)
                            {
                                return false;
                            }

                            stage.Platform.AsPlugin(stage.CallerId, services =>
                            {
                                services.Rows.UpdateLocking(row.Id, new RowValues().Set(TextColumns.SavedOn, stage.Now));
                                return 0;
                            });
                            return true;
                        });

                        // Or deletes it: a row that is gone has changed as well.
                        AssertLosesTo(scenario, code, index, call, stage =>
                        {
                            FakeRow row = stage.Platform.RowByKey(read);
                            if (row == null)
                            {
                                return false;
                            }

                            stage.Platform.RemoveRow(row.Id);
                            return true;
                        });
                        continue;
                    }

                    KeyValuePair<int, string>? created = KindAndKeyOfCreate(call);
                    if (created.HasValue)
                    {
                        // Or creates the row this one has found missing: the key is taken.
                        tried++;
                        AssertLosesTo(scenario, code, index, call, stage =>
                        {
                            if (stage.Platform.RowByKey(created.Value.Value) != null)
                            {
                                return false;
                            }

                            stage.Platform.AddRow(created.Value.Key, created.Value.Value, FakePlatform.SystemUserId, null);
                            return true;
                        });
                    }
                }

                Assert.True(tried > 0, "the request writes no row another one could have written");
                return;
            }

            Assert.Fail("a fault this fake cannot show: " + fault);
        }

        /// <summary>
        /// Runs the scenario with another request getting in before the service call of
        /// that index: this one ends with the code, leaves no row, and what the other
        /// did stays as the other left it.
        /// </summary>
        private static void AssertLosesTo(TestJson scenario, string code, int at, string call, Func<Stage, bool> theOther)
        {
            Stage stage = Arrange(scenario);
            FakePlatform platform = stage.Platform;
            int seen = 0;
            string afterTheOther = null;
            platform.BeforeCall = service =>
            {
                if (seen++ == at && theOther(stage))
                {
                    afterTheOther = platform.Fingerprint();
                }
            };
            FakeRequestError error = Assert.Throws<FakeRequestError>(() => stage.Create());
            platform.BeforeCall = null;
            Assert.True(afterTheOther != null, "nothing for another request to do before: " + call);
            Assert.Equal(code, error.PluginCode);
            Assert.Null(platform.Row(RequestId));
            Assert.Equal(afterTheOther, platform.Fingerprint());
        }

        /// <summary>The key of the row a call changes or deletes under its row version, or null.</summary>
        private static string KeyOfCheckedWrite(string call)
        {
            const string update = "rows.update ";
            const string ifVersion = " if version";
            const string delete = "rows.delete ";
            string kindAndKey;
            if (call.StartsWith(update, StringComparison.Ordinal) && call.EndsWith(ifVersion, StringComparison.Ordinal))
            {
                kindAndKey = call.Substring(update.Length, call.Length - update.Length - ifVersion.Length);
            }
            else if (call.StartsWith(delete, StringComparison.Ordinal))
            {
                kindAndKey = call.Substring(delete.Length);
            }
            else
            {
                return null;
            }

            int blank = kindAndKey.IndexOf(' ');
            Assert.True(blank > 0, "a write that names no row: " + call);
            return kindAndKey.Substring(blank + 1);
        }

        /// <summary>Kind and key of the row a call creates, or null.</summary>
        private static KeyValuePair<int, string>? KindAndKeyOfCreate(string call)
        {
            const string create = "rows.create ";
            if (!call.StartsWith(create, StringComparison.Ordinal))
            {
                return null;
            }

            string kindAndKey = call.Substring(create.Length);
            int blank = kindAndKey.IndexOf(' ');
            Assert.True(blank > 0, "a create that names no row: " + call);
            return new KeyValuePair<int, string>(RowKindNamed(kindAndKey.Substring(0, blank)), kindAndKey.Substring(blank + 1));
        }

        /// <summary>
        /// What a rejection has written (contract §6.12, `requestRow.rejectionWrites`):
        /// nothing but the request row, and for the codes the contract excepts only the
        /// named columns of the caller's own row of the named kind. A time that is
        /// written there is the time of the request.
        /// </summary>
        private static void AssertRejectionWrites(string code, Stage stage, Dictionary<Guid, FakeRow> rowsBefore)
        {
            TestJson rule = TestData.InstalledContract["requestRow"]["rejectionWrites"];
            Assert.Equal("nothing", rule["otherwise"].AsString());
            TestJson excepted = rule["exceptions"][code];
            int? kindExcepted = excepted == null ? (int?)null : RowKindNamed(excepted["row"].AsString());
            List<string> columnsExcepted = excepted == null ? new List<string>() : excepted["columns"].Strings();
            string ownUsage = TextKeys.Usage(TextKeys.IdText(stage.CallerId), stage.Now);

            int others = 0;
            int written = 0;
            bool wrote = false;
            foreach (FakeRow row in stage.Platform.Rows)
            {
                if (row.Key == stage.RequestKey)
                {
                    continue;
                }

                others++;
                FakeRow was;
                Assert.True(rowsBefore.TryGetValue(row.Id, out was), "a rejection created " + row.Key);
                Assert.Equal(was.OwnerId, row.OwnerId);
                if (row.Version == was.Version)
                {
                    continue;
                }

                written++;
                Assert.True(row.Kind == kindExcepted, "a rejection with " + code + " wrote " + row.Key);
                if (row.Kind == RowKinds.Usage)
                {
                    Assert.True(row.Key == ownUsage, "a rejection with " + code + " wrote the usage of another user or day: " + row.Key);
                }

                var names = new HashSet<string>(was.Values.Names, StringComparer.Ordinal);
                names.UnionWith(row.Values.Names);
                foreach (string name in names)
                {
                    bool same = Equals(was.Values[name], row.Values[name]);
                    if (!columnsExcepted.Contains(name))
                    {
                        Assert.True(same, "a rejection with " + code + " changed " + name + " of " + row.Key);
                    }
                    else if (!same)
                    {
                        wrote = true;
                        if (row.Values[name] is DateTime)
                        {
                            Assert.True(stage.Now.Equals(row.Values[name]), name + " of " + row.Key + " is not the time of the request");
                        }
                    }
                }
            }

            Assert.True(others == rowsBefore.Count, "a rejection removed a row");
            Assert.True(wrote == (excepted != null), "what " + code + " writes is not what the contract says");
            Assert.True(written <= 1, "a rejection with " + code + " wrote more than one row");
        }

        private static Dictionary<Guid, FakeRow> Snapshot(FakePlatform platform)
        {
            var all = new Dictionary<Guid, FakeRow>();
            foreach (FakeRow row in platform.Rows)
            {
                all[row.Id] = new FakeRow
                {
                    Id = row.Id,
                    Version = row.Version,
                    OwnerId = row.OwnerId,
                    CreatedBy = row.CreatedBy,
                    CreatedOn = row.CreatedOn,
                    Values = row.Values.Copy(),
                };
            }

            return all;
        }

        /// <summary>The lines of a fingerprint whose key counts: id, row version and key of a row each.</summary>
        private static string Lines(string fingerprint, Func<string, bool> keyCounts)
        {
            var kept = new List<string>();
            foreach (string line in fingerprint.Split('\n'))
            {
                if (line.Length == 0)
                {
                    continue;
                }

                // The id has 36 characters; the row version ends at the next blank.
                string key = line.Substring(line.IndexOf(' ', 37) + 1);
                if (keyCounts(key))
                {
                    kept.Add(line);
                }
            }

            kept.Sort(StringComparer.Ordinal);
            return string.Join("\n", kept);
        }

        private static void AssertExactFields(string where, TestJson value, List<string> fields, List<string> optional = null)
        {
            var known = new List<string>(fields);
            known.AddRange(optional ?? new List<string>());
            AssertOnlyKnownFields(where, value, known);
            foreach (string field in fields)
            {
                Assert.True(value.Has(field), where + " lacks " + field);
            }
        }

        private static void AssertOnlyKnownFields(string where, TestJson value, List<string> known)
        {
            foreach (KeyValuePair<string, TestJson> member in value.Members)
            {
                Assert.True(known.Contains(member.Key), where + " has a field the contract does not know: " + member.Key);
            }
        }

        /// <summary>A scenario set up in the model, with the request it sends.</summary>
        private sealed class Stage
        {
            public FakePlatform Platform;
            public Guid CallerId;
            public Guid? InitiatedBy;
            public RowValues Sent;
            public string RequestKey;
            public RequestKindSpec Kind;
            public DateTime Now;

            public Guid Create()
            {
                return Platform.Create(CallerId, Sent.Copy(), InitiatedBy);
            }

            public void AssertRefused(string code)
            {
                string everythingBefore = Platform.Fingerprint();
                FakeRequestError error = Assert.Throws<FakeRequestError>(() => Create());
                Assert.Equal(code, error.PluginCode);
                Assert.Null(Platform.Row(RequestId));
                Assert.Equal(everythingBefore, Platform.Fingerprint());
            }
        }

        private static Stage Arrange(TestJson scenario)
        {
            DateTime now = Time(scenario["now"].AsString());
            TestJson caller = scenario["caller"];
            Guid callerId = new Guid(caller["userId"].AsString());
            TestJson request = scenario["request"];
            TestJson before = scenario["before"];
            RequestKindSpec kind = KindNamed(request["kind"].AsString());

            var platform = new FakePlatform(now);
            platform.AddUser(callerId, admin: caller["admin"].AsBool());

            // Every user a scenario names exists and is active. Rights on host records
            // has nobody but the caller.
            foreach (Match named in AnyId.Matches(scenario.ToCompact()))
            {
                var user = new Guid(named.Value);
                if (!platform.HasUser(user))
                {
                    platform.AddUser(user);
                }
            }

            // Unless the scenario says what is different about one of them.
            foreach (TestJson person in People(before))
            {
                var id = new Guid(person["userId"].AsString());
                switch (person["is"].AsString())
                {
                    case "gone":
                        platform.RemoveUser(id);
                        break;
                    case "disabled":
                        platform.User(id).Active = false;
                        break;
                    case "notReadable":
                        platform.User(id).HiddenFrom.Add(callerId);
                        break;
                    case "applicationUser":
                        platform.User(id).IsApplication = true;
                        break;
                    case "supportUser":
                        platform.User(id).AccessMode = FakeUser.SupportAccess;
                        break;
                    case "nonInteractive":
                        platform.User(id).AccessMode = FakeUser.NonInteractiveAccess;
                        break;
                    default:
                        throw new InvalidOperationException("nobody knows how to set up a person who is " + person["is"].AsString());
                }
            }

            bool supported = before["columnSupported"].AsBool();
            Host(platform, request["columns"], supported);
            foreach (TestJson row in before["rows"].Items)
            {
                Host(platform, row["columns"], supported);
            }

            foreach (string name in TableNames(platform, request["columns"], before["rows"]))
            {
                FakeHostTable table = platform.Table(name);
                Grant(platform.User(callerId), table.ReadPrivilege, caller["hostRead"].AsBool());
                Grant(platform.User(callerId), table.WritePrivilege, caller["hostWrite"].AsBool());
                Grant(platform.User(callerId), table.CreatePrivilege, caller["hostCreate"].AsBool());
            }

            if (!before["hostRecord"].IsNull)
            {
                foreach (string[] place in RecordsNamed(request["columns"], before["rows"]))
                {
                    TestJson host = before["hostRecord"];
                    FakeHostRecord record = platform.Table(place[0]).AddRecord(
                        new Guid(place[1]),
                        place[2],
                        host["plainText"].AsString(),
                        new Guid(host["createdBy"].AsString()),
                        Time(host["createdOn"].AsString()));
                    record.ModifiedBy = new Guid(host["modifiedBy"].AsString());
                    record.ModifiedOn = Time(host["modifiedOn"].AsString());
                    if (caller["hostRead"].AsBool())
                    {
                        record.Readers.Add(callerId);
                    }

                    if (caller["hostWrite"].AsBool())
                    {
                        record.Writers.Add(callerId);
                    }

                    if (caller.Has("hostShare") && caller["hostShare"].AsBool())
                    {
                        record.Sharers.Add(callerId);
                    }
                }
            }

            foreach (TestJson row in before["rows"].Items)
            {
                int rowKind = RowKindNamed(row["kind"].AsString());

                // A service row that is the plug-in's own belongs to SYSTEM. A planted one,
                // and every request row, belongs to the caller.
                bool ofSystem = rowKind != RowKinds.Request && row["genuine"].AsBool();
                TestJson created = row["columns"][CreatedOn];
                platform.AddRow(
                    rowKind,
                    row["key"].AsString(),
                    ofSystem ? FakePlatform.SystemUserId : callerId,
                    Columns(row["columns"]),
                    created == null ? (DateTime?)null : Time(created.AsString()));
            }

            // Who runs a scenario sets the six fixed columns. A scenario may name one of
            // the columns under `requestMayOverride` itself; then its value counts, and so
            // the violations of the protocol come about. Id, key and name it cannot name.
            string requestKey = TextKeys.Request(TextKeys.IdText(RequestId));
            RowValues sent = new RowValues()
                .Set(TextColumns.PrimaryId, RequestId)
                .Set(TextColumns.Key, requestKey)
                .Set(TextColumns.Name, requestKey)
                .Set(TextColumns.Kind, RowKinds.Request)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                .Set(TextColumns.RequestKind, kind.Value);
            List<string> mayOverride = Format["requestMayOverride"].Strings();
            RowValues columns = Columns(request["columns"], TextColumns.Owner);
            foreach (string name in columns.Names)
            {
                if (sent.Contains(name) || name == TextColumns.Owner)
                {
                    Assert.True(mayOverride.Contains(name), "a scenario cannot set " + name);
                }

                sent[name] = columns[name];
            }

            return new Stage
            {
                Platform = platform,
                CallerId = callerId,
                Sent = sent,
                RequestKey = requestKey,
                Kind = kind,
                Now = now,
            };
        }

        private static IReadOnlyList<TestJson> People(TestJson before)
        {
            return before.Has("people") ? before["people"].Items : new TestJson[0];
        }

        private static void AssertColumn(string key, string column, TestJson expected, object actual)
        {
            string where = key + " " + column;
            if (expected.IsNull)
            {
                Assert.True(actual == null, where + " is not empty");
                return;
            }

            ColumnSpec spec = Contract.Column(column);
            Assert.True(spec != null, where + " is no column of the table");
            if (expected.Kind == TestJsonKind.Object)
            {
                Assert.True(actual is string, where + " is empty");
                Assert.True(
                    TestJson.SameContent(expected, TestJson.Parse((string)actual)),
                    where + ": expected " + expected.ToCompact() + ", got " + actual);
            }
            else if (spec.Type == ColumnType.DateTime)
            {
                Assert.True(actual is DateTime, where + " is empty");
                Assert.True(Time(expected.AsString()) == (DateTime)actual, where + ": expected " + expected.AsString());
            }
            else if (expected.Kind == TestJsonKind.Number)
            {
                Assert.True(expected.AsInt().Equals(actual), where + ": expected " + expected.Text + ", got " + actual);
            }
            else if (expected.Kind == TestJsonKind.Boolean)
            {
                Assert.True(expected.AsBool().Equals(actual), where + ": expected " + expected.AsBool() + ", got " + actual);
            }
            else
            {
                Assert.True(expected.AsString().Equals(actual), where + ": expected " + expected.AsString() + ", got " + actual);
            }
        }

        /// <summary>
        /// The columns of a row or a request as the model takes them. `owner` names the
        /// one column that is no column of the contract and holds a reference to a user.
        /// </summary>
        private static RowValues Columns(TestJson columns, string owner = null)
        {
            var values = new RowValues();
            foreach (KeyValuePair<string, TestJson> column in columns.Members)
            {
                if (column.Key == CreatedOn)
                {
                    continue;
                }

                if (owner != null && column.Key == owner)
                {
                    values[column.Key] = new RowRef("systemuser", new Guid(column.Value.AsString()));
                    continue;
                }

                ColumnSpec spec = Contract.Column(column.Key);
                Assert.True(spec != null, column.Key + " is no column of the table");
                TestJson value = column.Value;
                switch (value.Kind)
                {
                    case TestJsonKind.Object:
                        // Without white space and in the order of the file.
                        values[column.Key] = value.ToCompact();
                        break;
                    case TestJsonKind.Number:
                        values[column.Key] = value.AsInt();
                        break;
                    case TestJsonKind.Boolean:
                        values[column.Key] = value.AsBool();
                        break;
                    case TestJsonKind.String:
                        values[column.Key] = spec.Type == ColumnType.DateTime
                            ? (object)Time(value.AsString())
                            : value.AsString();
                        break;
                    default:
                        values[column.Key] = null;
                        break;
                }
            }

            return values;
        }

        private static void Host(FakePlatform platform, TestJson columns, bool supported)
        {
            TestJson table = columns[TextColumns.RecordTable];
            TestJson field = columns[TextColumns.SourceField];
            if (table == null || field == null)
            {
                return;
            }

            FakeHostTable host = platform.HasTable(table.AsString())
                ? platform.Table(table.AsString())
                : platform.AddTable(table.AsString());
            if (!host.Columns.ContainsKey(field.AsString()))
            {
                // A column that does not satisfy `U`: here, one with column security.
                host.AddColumn(field.AsString()).Secured = !supported;
            }
        }

        private static IEnumerable<string> TableNames(FakePlatform platform, TestJson requestColumns, TestJson rows)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            if (requestColumns[TextColumns.RecordTable] != null)
            {
                names.Add(requestColumns[TextColumns.RecordTable].AsString());
            }

            foreach (TestJson row in rows.Items)
            {
                if (row["columns"][TextColumns.RecordTable] != null)
                {
                    names.Add(row["columns"][TextColumns.RecordTable].AsString());
                }
            }

            names.RemoveWhere(name => !platform.HasTable(name));
            return names;
        }

        /// <summary>
        /// The records `hostRecord` stands for: the one the request names, or, for a
        /// request that names none, the ones the field states point to.
        /// </summary>
        private static IEnumerable<string[]> RecordsNamed(TestJson requestColumns, TestJson rows)
        {
            if (requestColumns[TextColumns.RecordId] != null)
            {
                yield return new[]
                {
                    requestColumns[TextColumns.RecordTable].AsString(),
                    requestColumns[TextColumns.RecordId].AsString(),
                    requestColumns[TextColumns.SourceField].AsString(),
                };
                yield break;
            }

            if (requestColumns[TextColumns.RecordTable] != null)
            {
                // A request for a record that is not saved yet names no record.
                yield break;
            }

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (TestJson row in rows.Items)
            {
                TestJson columns = row["columns"];
                if (row["kind"].AsString() == "fieldstate" && seen.Add(row["key"].AsString()))
                {
                    yield return new[]
                    {
                        columns[TextColumns.RecordTable].AsString(),
                        columns[TextColumns.RecordId].AsString(),
                        columns[TextColumns.SourceField].AsString(),
                    };
                }
            }
        }

        private static void Grant(FakeUser user, string privilege, bool held)
        {
            if (held)
            {
                user.Privileges.Add(privilege);
            }
        }

        /// <summary>
        /// The scenario of that id. The word the contract sets where the id of the user
        /// SYSTEM would stand is replaced by the id this model gives that user.
        /// </summary>
        private static TestJson Find(string id)
        {
            string word = "\"" + Format["system"].AsString() + "\"";
            string system = "\"" + FakePlatform.SystemUserId.ToString("D") + "\"";
            foreach (TestJson scenario in ScenariosThatHold())
            {
                if (scenario["id"].AsString() == id)
                {
                    return TestJson.Parse(scenario.ToCompact().Replace(word, system));
                }
            }

            throw new InvalidOperationException("no scenario " + id);
        }

        private static RequestKindSpec KindNamed(string name)
        {
            foreach (RequestKindSpec kind in RequestKindSpecs.All)
            {
                if (kind.Name == name)
                {
                    return kind;
                }
            }

            throw new InvalidOperationException("no request kind " + name);
        }

        private static int RowKindNamed(string name)
        {
            foreach (KeyValuePair<string, int> kind in RowKinds.All)
            {
                if (kind.Key == name)
                {
                    return kind.Value;
                }
            }

            throw new InvalidOperationException("no row kind " + name);
        }

        internal static DateTime Time(string text)
        {
            return DateTime.ParseExact(
                text,
                "yyyy-MM-dd'T'HH:mm:ss'Z'",
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
        }
    }
}
