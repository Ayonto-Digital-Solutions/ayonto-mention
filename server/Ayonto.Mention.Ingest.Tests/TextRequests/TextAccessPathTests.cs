using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// What a request asks the platform, call for call. The lists below are the whole
    /// conversation of each request kind in its ordinary case: every query with its
    /// access path (the full key, the beginning of a key, the owner, the primary key),
    /// its filters, its order and its upper limit, and every write.
    ///
    /// A change of the code that adds a query, drops a limit or searches without the
    /// index shows here as a changed line.
    /// </summary>
    public sealed class TextAccessPathTests
    {
        private const string Guard = "metadata.keyindex\nrows.query by owner kind=request notExpired top=50";
        private const string Processing = "rows.query by owner kind=request notExpired top=50";
        private const string RowOfTheRequest = "rows.query by id top=1";
        private const string E = "rows.query by key s|account|description top=1";
        private const string U = "metadata.query account|description";
        private const string L = "rights.privilege prvReadaccount\nhosts.query account by primary key as user";
        private const string FieldStateByKey = "rows.query by key f|account|{record}|description top=1";
        private const string DraftByKey = "rows.query by key d|account|{record}|description|{caller} top=1";
        private const string UnboundByKey = "rows.query by key dn|{caller}|account|{draft}|description top=1";
        private const string OpenMentions = "rows.query by key range m|account|{record}|description|% genuine episodeOpen order=KeyAscending top=200";
        private const string UsageByKey = "rows.query by key u|{caller}|20261222 top=1";

        private static readonly Dictionary<string, string[]> Expected = new Dictionary<string, string[]>(StringComparer.Ordinal)
        {
            {
                "settings.read",
                new[]
                {
                    // Create: nothing but the two counts of open requests.
                    Guard, Processing,
                    "--",
                    RowOfTheRequest, E, U,
                    "rights.privilege prvWriteayonto_Text",
                    "rows.query by key x|cleanup top=1",
                }
            },
            {
                "field.read",
                new[]
                {
                    Guard, Processing, E, U, L, FieldStateByKey,
                    "rows.query by key range d|account|{record}|description|% genuine hash notExpired order=SavedOnDescending top=10",
                    "rows.query by key range dn|{creator}|account|% genuine hash field notExpired top=2",
                    "--",
                    RowOfTheRequest, E, U, L, FieldStateByKey, DraftByKey,
                }
            },
            {
                "draft.save",
                new[]
                {
                    Guard, Processing, E, U, L,
                    "rights.access account",
                    DraftByKey, UsageByKey,
                    "rows.create usage u|{caller}|20261222",
                    UsageByKey,
                    "rows.update usage u|{caller}|20261222 without version",
                    "rows.create draft d|account|{record}|description|{caller}",
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                // Somebody types: the draft that is replaced belongs to no saved text.
                "draft.save over a draft",
                new[]
                {
                    Guard, Processing, E, U, L,
                    "rights.access account",
                    DraftByKey,
                    "rows.update draft d|account|{record}|description|{caller} if version",
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                // The draft that is replaced belongs to the saved text: the adoption rule
                // reads the field state, asks the metadata anew and the right to write.
                "draft.save over the draft of the saved text",
                new[]
                {
                    Guard, Processing, E, U, L,
                    "rights.access account",
                    DraftByKey, FieldStateByKey, U,
                    "rights.access account",
                    "rows.create fieldstate f|account|{record}|description",
                    "rows.update draft d|account|{record}|description|{caller} if version",
                    OpenMentions,
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                "draft.save for an unsaved record",
                new[]
                {
                    Guard, Processing, E, U,
                    "rights.privilege prvCreateaccount",
                    UnboundByKey,
                    "rows.query by key range dn|{caller}|% genuine notExpired top=20",
                    UsageByKey,
                    "rows.create usage u|{caller}|20261222",
                    UsageByKey,
                    "rows.update usage u|{caller}|20261222 without version",
                    "rows.create draft dn|{caller}|account|{draft}|description",
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                "draft.commit",
                new[]
                {
                    Guard, Processing, E, U, L, DraftByKey, FieldStateByKey,
                    "rights.access account",
                    "rows.create fieldstate f|account|{record}|description",
                    "rows.delete draft d|account|{record}|description|{caller}",
                    OpenMentions,
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                "draft.bind",
                new[]
                {
                    Guard, Processing, E, U, L, UnboundByKey, FieldStateByKey,
                    "rights.access account",
                    DraftByKey,
                    "rows.create fieldstate f|account|{record}|description",
                    "rows.delete draft dn|{caller}|account|{draft}|description",
                    OpenMentions,
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                // The person the creator of the record is, mentioned for the first time.
                "mention.register",
                new[]
                {
                    Guard, Processing, E, U, L,
                    "rights.access account",
                    "rights.privilege prvReadUser\nhosts.user by primary key as user",
                    "rows.query by key range m|account|{record}|description|{creator}|% genuine order=EpisodeDescending top=1",
                    "rows.query by key range m|account|{record}|% genuine recipient withinCooldown top=1",
                    OpenMentions, UsageByKey,
                    "rows.create usage u|{caller}|20261222",
                    UsageByKey,
                    "rows.update usage u|{caller}|20261222 without version",
                    "rows.query by key m|account|{record}|description|{creator}|1 top=1",
                    "rows.create mention m|account|{record}|description|{creator}|1",
                    "rows.update mention m|account|{record}|description|{creator}|1 without version",
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                "settings.save",
                new[]
                {
                    Guard, Processing,
                    "rights.privilege prvWriteayonto_Text",
                    U, E,
                    "rows.update settings s|account|description if version",
                    "--",
                    RowOfTheRequest,
                }
            },
            {
                "cleanup.run",
                new[]
                {
                    Guard, Processing,
                    "rows.query by key x|cleanup top=1",
                    "rows.create maintenance x|cleanup",
                    "rows.query by key x|cleanup top=1",
                    "rows.query by key range u|% order=KeyAscending top=1000",
                    "rows.query by key range f|% toEmpty order=KeyAscending top=1000",
                    "rows.query by key range d|% order=KeyAscending top=1000",
                    "rows.query by key range dn|% order=KeyAscending top=1000",
                    "rows.query by key range m|% toRequestAgain order=KeyAscending top=1000",
                    "rows.query by key range r|% order=KeyAscending top=1000",
                    "rows.update maintenance x|cleanup without version",
                    "--",
                    RowOfTheRequest,
                }
            },
        };

        public static IEnumerable<object[]> Kinds()
        {
            foreach (string name in Expected.Keys)
            {
                yield return new object[] { name };
            }
        }

        [Fact]
        public void every_request_kind_of_this_version_has_its_list()
        {
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                if (IsInstalled(kind))
                {
                    Assert.True(Expected.ContainsKey(kind["name"].AsString()), "no list of calls for " + kind["name"].AsString());
                }
            }
        }

        /// <summary>`shares.revoke` belongs to the delivery, and so do the tests of what it asks.</summary>
        private static bool IsInstalled(TestJson kind)
        {
            RequestKindSpec spec = Contract.RequestKind(TextContractTests.Number(kind["value"]));
            return spec.IsAvailable && spec.Value != RequestKinds.SharesRevoke;
        }

        [Theory]
        [MemberData(nameof(Kinds))]
        public void a_request_asks_exactly_this(string name)
        {
            var world = new TextWorld();
            Guid user = TextWorld.Caller;
            RowValues request;
            switch (name)
            {
                case "settings.read":
                    request = world.ColumnRequest(RequestKinds.SettingsRead);
                    break;
                case "field.read":
                    request = world.RecordRequest(RequestKinds.FieldRead);
                    break;
                case "draft.save":
                    request = world.SaveDraft(TextWorld.Markdown, TextWorld.Plain);
                    break;
                case "draft.save over a draft":
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, "Hallo Wel");
                    request = world.SaveDraft("Hallo Welten", "Hallo Welten", 2);
                    break;
                case "draft.save over the draft of the saved text":
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    request = world.SaveDraft("Hallo Welten", "Hallo Welten", 2);
                    break;
                case "draft.save for an unsaved record":
                    request = world.SaveUnboundDraft(TextWorld.Markdown, TextWorld.Plain);
                    break;
                case "draft.commit":
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    request = world.Commit();
                    break;
                case "draft.bind":
                    world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    request = world.Bind();
                    break;
                case "mention.register":
                    world.EnableMentions();
                    request = world.Register(TextWorld.Other);
                    break;
                case "settings.save":
                    user = TextWorld.Admin;
                    request = world.SaveSettings("{\"enabled\":true}");
                    break;
                default:
                    request = world.Request(RequestKinds.CleanupRun);
                    break;
            }

            Guid id = world.Platform.Create(user, request);
            var actual = new List<string>(world.Platform.LastCalls) { "--" };
            world.Platform.Retrieve(user, id);
            actual.AddRange(world.Platform.LastCalls);
            Assert.Equal(RequestStatuses.Done, world.Platform.Row(id).Values.Number(TextColumns.RequestStatus));

            var expected = new List<string>();
            foreach (string lines in Expected[name])
            {
                foreach (string line in lines.Split('\n'))
                {
                    expected.Add(line
                        .Replace("{record}", TextWorld.RecordId)
                        .Replace("{draft}", TextWorld.DraftId)
                        .Replace("{caller}", TextWorld.Id(user))
                        .Replace("{creator}", TextWorld.Id(TextWorld.Other)));
                }
            }

            Assert.Equal(string.Join("\n", expected), string.Join("\n", actual));
        }

        [Fact]
        public void the_support_of_a_column_is_asked_anew_exactly_where_the_contract_says()
        {
            // §6.5: the answer of U is kept five minutes at most. The request kinds that
            // change a service row because of the host value or of the settings ask anyway.
            var anew = new HashSet<string>(TestData.Contract["uncachedSupportCheck"].Strings(), StringComparer.Ordinal);
            Assert.Equal(
                new[] { "field.read", "draft.commit", "draft.bind", "settings.save", "cleanup.run" },
                TestData.Contract["uncachedSupportCheck"].Strings());

            var asked = new Dictionary<string, bool>(StringComparer.Ordinal);
            Func<string, Action<TextWorld>, Func<TextWorld, Guid>, Guid> run = (name, prepare, create) =>
            {
                var world = new TextWorld();
                if (prepare != null)
                {
                    prepare(world);
                }

                // A read of the settings fills the cache.
                world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).AssertDone();
                Assert.Equal(1, Asked(world));

                Guid id = create(world);
                asked[name] = Asked(world) > 1;
                Assert.Equal(RequestStatuses.Done, world.Platform.Row(id).Values.Number(TextColumns.RequestStatus));

                // Of the retrieves only the one that delivers Markdown asks anew.
                int before = Asked(world);
                world.Platform.Retrieve(world.Platform.Row(id).OwnerId, id);
                bool asksAtRetrieve = Asked(world) > before;
                Assert.True(
                    asksAtRetrieve == (Array.IndexOf(new[] { "field.read" }, name) >= 0),
                    "the retrieve of " + name + (asksAtRetrieve ? " asks anew" : " uses the cache"));
                Assert.Equal(new[] { "field.read" }, TextRules.ResultStepUncachedSupportCheck);
                return id;
            };

            run("settings.read", null, w => w.Platform.Create(TextWorld.Caller, w.ColumnRequest(RequestKinds.SettingsRead)));
            run("field.read", null, w => w.Platform.Create(TextWorld.Caller, w.RecordRequest(RequestKinds.FieldRead)));
            run("draft.save", null, w => w.Platform.Create(TextWorld.Caller, w.SaveDraft(TextWorld.Markdown, TextWorld.Plain)));
            run(
                "draft.commit",
                w => w.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain),
                w => w.Platform.Create(TextWorld.Caller, w.Commit()));
            run(
                "draft.bind",
                w => w.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain),
                w => w.Platform.Create(TextWorld.Caller, w.Bind()));
            run(
                "mention.register",
                w => w.EnableMentions(),
                w => w.Platform.Create(TextWorld.Caller, w.Register(TextWorld.Other)));
            run("settings.save", null, w => w.Platform.Create(TextWorld.Admin, w.SaveSettings("{\"enabled\":true}")));
            run(
                "cleanup.run",
                w => w.FieldState("Fassung", TextWorld.Plain, 3),
                w => w.Platform.Create(TextWorld.Caller, w.Request(RequestKinds.CleanupRun)));

            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                string name = kind["name"].AsString();
                if (IsInstalled(kind))
                {
                    Assert.True(asked.ContainsKey(name), "no case for " + name);
                    Assert.True(anew.Contains(name) == asked[name], name + (asked[name] ? " asks anew" : " uses the cache"));
                }
            }
        }

        private static int Asked(TextWorld world)
        {
            int count = 0;
            foreach (string call in world.Platform.AllCalls)
            {
                count += call == U ? 1 : 0;
            }

            return count;
        }

        [Fact]
        public void on_a_table_of_the_organization_the_privilege_decides_whether_the_caller_may_write()
        {
            // §6.5, S: the rows of such a table have no owner, so there is no access to ask
            // for. The Write privilege on the table is the answer.
            var world = new TextWorld();
            world.Account.OrganizationOwned = true;
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain)).AssertDone();
            Assert.Contains("rights.privilege " + world.Account.WritePrivilege, world.Platform.AllCalls);
            Assert.DoesNotContain("rights.access " + TextWorld.Table, world.Platform.AllCalls);
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            Assert.DoesNotContain("rights.access " + TextWorld.Table, world.Platform.AllCalls);

            // Without the privilege there is no write access, whatever the record says.
            world.Platform.User(TextWorld.Caller).Privileges.Remove(world.Account.WritePrivilege);
            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.SaveDraft("*neu*", TextWorld.Plain, 2)).AssertRejected(TextErrors.HostNotWritable);
            Assert.Equal(before, world.ServiceRows());
            Assert.DoesNotContain("rights.access " + TextWorld.Table, world.Platform.AllCalls);
        }

        [Fact]
        public void no_query_goes_without_an_index_or_without_an_upper_limit()
        {
            // Everything this suite of requests asks, taken together.
            var world = new TextWorld();
            world.EnableMentions();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.Send(TextWorld.Caller, world.Register(TextWorld.Other));
            world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead));
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain));
            world.Send(TextWorld.Caller, world.Commit());
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("x", "y"));
            world.Send(TextWorld.Caller, world.Bind());
            world.SaveHost("Neu", TextWorld.Other, world.Now);
            world.Draft(TextWorld.Other, "*Neu*", "Neu", baseVersion: 1);
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}"));
            world.Send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));

            int queries = 0;
            foreach (string call in world.Platform.AllCalls)
            {
                if (!call.StartsWith("rows.query", StringComparison.Ordinal))
                {
                    continue;
                }

                queries++;
                bool indexed = call.StartsWith("rows.query by key ", StringComparison.Ordinal)
                    || call.StartsWith("rows.query by key range ", StringComparison.Ordinal)
                    || call.StartsWith("rows.query by owner ", StringComparison.Ordinal)
                    || call.StartsWith("rows.query by id ", StringComparison.Ordinal);
                Assert.True(indexed, "a query without one of the three access paths: " + call);

                // Every query names how many rows it takes at most, and never more than
                // the platform delivers without paging.
                int top = call.LastIndexOf(" top=", StringComparison.Ordinal);
                Assert.True(top > 0, "a query without an upper bound: " + call);
                int most = int.Parse(call.Substring(top + " top=".Length), System.Globalization.CultureInfo.InvariantCulture);
                Assert.InRange(most, 1, FakePlatform.MostRowsOfAQuery);

                // A search by the beginning of a key never begins with a wildcard.
                if (call.StartsWith("rows.query by key range ", StringComparison.Ordinal))
                {
                    string pattern = call.Substring("rows.query by key range ".Length);
                    Assert.False(pattern.StartsWith("%", StringComparison.Ordinal) || pattern.StartsWith("_", StringComparison.Ordinal), call);
                    Assert.True(pattern.IndexOf('|') > 0 && pattern.IndexOf('|') < pattern.IndexOf('%'), call);
                }
            }

            Assert.True(queries > 40, "only " + queries + " queries were looked at");

            // The host table is only ever asked for one record by its primary key.
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("hosts.", StringComparison.Ordinal))
                {
                    Assert.True(
                        call == "hosts.query account by primary key as user"
                            || call == "hosts.query account by primary key as system"
                            || call == "hosts.user by primary key as user",
                        call);
                }
            }
        }

        [Fact]
        public void a_table_name_with_an_underscore_does_not_find_rows_of_a_look_alike_table()
        {
            // `_` is a wildcard in a search pattern. A search for the drafts of `new_note`
            // must not find those of `newxnote`.
            var world = new TextWorld(enabled: false);
            foreach (string table in new[] { "new_note", "newxnote" })
            {
                FakeHostTable host = world.Platform.AddTable(table);
                host.AddColumn(TextWorld.Field);
                host.AddRecord(new Guid(TextWorld.RecordId), TextWorld.Field, TextWorld.Plain, TextWorld.Other, world.Now.AddDays(-30));
                host.Records[new Guid(TextWorld.RecordId)].Readers.Add(TextWorld.Caller);
                host.Records[new Guid(TextWorld.RecordId)].Writers.Add(TextWorld.Caller);
                world.Platform.User(TextWorld.Caller).Privileges.Add(host.ReadPrivilege);
                world.Platform.User(TextWorld.Caller).Privileges.Add(host.WritePrivilege);
                world.Platform.AddRow(
                    RowKinds.Settings,
                    TextKeys.Settings(table, TextWorld.Field),
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.Version, 1).Set(TextColumns.Data, "{\"enabled\":true}"));
            }

            // A draft that fits the text, of somebody who may write: for the look-alike table only.
            string caller = TextWorld.Id(TextWorld.Caller);
            world.Platform.AddRow(
                RowKinds.Draft,
                TextKeys.Draft("newxnote", TextWorld.RecordId, TextWorld.Field, caller),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, "newxnote")
                    .Set(TextColumns.RecordId, TextWorld.RecordId)
                    .Set(TextColumns.SourceField, TextWorld.Field)
                    .Set(TextColumns.ActorUserId, caller)
                    .Set(TextColumns.Markdown, "**falsche** Tabelle")
                    .Set(TextColumns.PlainHash, PlainText.Hash(TextWorld.Plain))
                    .Set(TextColumns.Sequence, 1)
                    .Set(TextColumns.SavedOn, world.Now)
                    .Set(TextColumns.ExpiresOn, world.Now.AddDays(1)));

            TextAnswer read = world.Send(
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "new_note"));
            read.AssertDone();
            Assert.Equal("none", read.Result["state"].AsString());
            Assert.Null(world.Platform.RowByKey(TextKeys.FieldState("new_note", TextWorld.RecordId, TextWorld.Field)));
            Assert.NotNull(world.Platform.RowByKey(TextKeys.Draft("newxnote", TextWorld.RecordId, TextWorld.Field, caller)));
            Assert.Contains(
                "rows.query by key range d|new[_]note|" + TextWorld.RecordId + "|description|% genuine hash notExpired order=SavedOnDescending top=10",
                world.Platform.AllCalls);

            // The model does treat `_` as a wildcard: the unmasked pattern finds the other table's row.
            Assert.True(FakePlatform.Like("d|newxnote|x", "d|new_note|%"));
            Assert.False(FakePlatform.Like("d|newxnote|x", "d|new[_]note|%"));
            Assert.True(FakePlatform.Like("d|new_note|x", "d|new[_]note|%"));

            // The read for the look-alike table does adopt it.
            TextAnswer other = world.Send(
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "newxnote"));
            Assert.Equal("current", other.Result["state"].AsString());
        }
    }
}
