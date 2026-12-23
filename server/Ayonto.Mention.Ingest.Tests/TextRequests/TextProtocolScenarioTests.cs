using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The shared scenarios (contract §6.13): `testvectors/text-protocol.json` describes
    /// requests with the state before them and what is expected. The tests of the control
    /// run the same file against their fake of the Web API; here each scenario is set up
    /// in the model of the organization service, sent to the plug-in, and its row or its
    /// error compared. Neither side can drift without one of the two runs showing it.
    ///
    /// The runner knows no scenario by name. It takes every scenario of the file that
    /// names this fake, and a test demands that none is left out.
    /// </summary>
    public sealed class TextProtocolScenarioTests
    {
        private const string ThisFake = "organizationService";
        private const string OtherFake = "webApi";
        private const string CreatedOn = "createdon";

        private static readonly Regex AnyId = new Regex(
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
            RegexOptions.CultureInvariant);

        public static IEnumerable<object[]> ScenariosOfThisFake()
        {
            foreach (TestJson scenario in TestData.Scenarios["scenarios"].Items)
            {
                if (scenario["runs"].Strings().Contains(ThisFake))
                {
                    yield return new object[] { scenario["id"].AsString() };
                }
            }
        }

        [Fact]
        public void no_scenario_of_the_file_is_left_out()
        {
            var here = new HashSet<string>(StringComparer.Ordinal);
            foreach (object[] scenario in ScenariosOfThisFake())
            {
                Assert.True(here.Add((string)scenario[0]), "two scenarios share the id " + scenario[0]);
            }

            Assert.Equal(TestData.Contract["contract"].AsString(), TestData.Scenarios["contract"].AsString());
            Assert.Equal(TextRules.SchemaVersion, TestData.Scenarios["schemaVersion"].AsInt());

            int inFile = 0;
            foreach (TestJson scenario in TestData.Scenarios["scenarios"].Items)
            {
                inFile++;
                string id = scenario["id"].AsString();
                List<string> runs = scenario["runs"].Strings();
                Assert.NotEmpty(runs);
                foreach (string fake in runs)
                {
                    Assert.True(fake == ThisFake || fake == OtherFake, id + " names a fake nobody has: " + fake);
                }

                // Only what the other fake alone can show may pass this one by: a
                // disturbance of the transport. Everything else is run here.
                bool onlyTheOther = scenario.Has("transport");
                Assert.True(onlyTheOther != runs.Contains(ThisFake), id + " is run by the wrong fake");
                Assert.Equal(!onlyTheOther, here.Contains(id));
            }

            Assert.True(here.Count > 0 && here.Count <= inFile);
        }

        [Theory]
        [MemberData(nameof(ScenariosOfThisFake))]
        public void scenario(string id)
        {
            TestJson scenario = Find(id);
            DateTime now = Time(scenario["now"].AsString());
            TestJson caller = scenario["caller"];
            Guid callerId = new Guid(caller["userId"].AsString());
            TestJson request = scenario["request"];
            TestJson before = scenario["before"];
            TestJson expect = scenario["expect"];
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

            // Who runs a scenario sets the six fixed columns and chooses the id.
            var requestId = new Guid("0f000000-0000-4000-8000-00000000f00d");
            string requestKey = TextKeys.Request(TextKeys.IdText(requestId));
            RowValues sent = Columns(request["columns"])
                .Set(TextColumns.PrimaryId, requestId)
                .Set(TextColumns.Key, requestKey)
                .Set(TextColumns.Name, requestKey)
                .Set(TextColumns.Kind, RowKinds.Request)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                .Set(TextColumns.RequestKind, kind.Value);

            string everythingBefore = platform.Fingerprint();
            string outcome = expect["outcome"].AsString();
            string code = expect["code"].IsNull ? null : expect["code"].AsString();

            if (outcome == "exception")
            {
                // createRecord fails with the code, and there is no row and no effect.
                FakeRequestError error = Assert.Throws<FakeRequestError>(() => platform.Create(callerId, sent));
                Assert.Equal(code, error.PluginCode);
                Assert.True(expect["result"].IsNull);
                Assert.Null(platform.Row(requestId));
                Assert.Equal(everythingBefore, platform.Fingerprint());
            }
            else
            {
                Assert.True(outcome == "done" || outcome == "rejected", "an outcome this fake cannot show: " + outcome);
                Guid rowId = platform.Create(callerId, sent);
                Assert.Equal(requestId, rowId);
                var answer = new TextAnswer(rowId, platform.Retrieve(callerId, rowId));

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

                    // A rejection writes nothing but the request row. The one exception is
                    // the lock on the usage row, which a request holds before it can know
                    // that the daily amount is used up.
                    Func<FakeRow, bool> counted = row => row.Kind != RowKinds.Request
                        && !(code == TextErrors.LimitDailyBytes && row.Kind == RowKinds.Usage);
                    Assert.Equal(Without(everythingBefore, platform, counted), platform.Fingerprint(counted));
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
                Assert.Equal(callerId, stored.OwnerId);
                Assert.Equal(now.AddMinutes(TextLimits.RequestTtlMinutes), stored.Values.Time(TextColumns.ExpiresOn));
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
            }

            if (scenario.Has("after"))
            {
                foreach (TestJson row in scenario["after"].Items)
                {
                    string key = row["key"].AsString();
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
                }
            }
        }

        private static string Without(string everythingBefore, FakePlatform platform, Func<FakeRow, bool> counted)
        {
            // The rows that were there before, reduced to the ones that count. A row the
            // request created or deleted shows as a difference.
            var kept = new List<string>();
            var uncounted = new HashSet<string>(StringComparer.Ordinal);
            foreach (FakeRow row in platform.Rows)
            {
                if (!counted(row))
                {
                    uncounted.Add(row.Id.ToString("D"));
                }
            }

            foreach (string line in everythingBefore.Split('\n'))
            {
                if (line.Length > 0 && !uncounted.Contains(line.Substring(0, 36)))
                {
                    kept.Add(line);
                }
            }

            kept.Sort(StringComparer.Ordinal);
            return string.Join("\n", kept);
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
            else
            {
                Assert.True(expected.AsString().Equals(actual), where + ": expected " + expected.AsString() + ", got " + actual);
            }
        }

        /// <summary>The columns of a row or a request as the model takes them.</summary>
        private static RowValues Columns(TestJson columns)
        {
            var values = new RowValues();
            foreach (KeyValuePair<string, TestJson> column in columns.Members)
            {
                if (column.Key == CreatedOn)
                {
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

        private static TestJson Find(string id)
        {
            foreach (TestJson scenario in TestData.Scenarios["scenarios"].Items)
            {
                if (scenario["id"].AsString() == id)
                {
                    return scenario;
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
