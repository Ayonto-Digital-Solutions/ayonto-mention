using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The guard (Create, stage 10) and what it stands for (contract §6.4): a role holder
    /// can create rows in the tool table, and nothing but this step decides that those
    /// rows are requests and nothing else. Every rule is broken here once.
    /// </summary>
    public sealed class TextGuardTests
    {
        private static string Sentence(string code)
        {
            return TextProtocolException.Describe(code);
        }

        private static void AssertRefused(TextWorld world, Guid user, RowValues request, string code, string column = null)
        {
            string before = world.Platform.Fingerprint();
            FakeRequestError error = world.Refused(user, request);
            Assert.Equal(code, error.PluginCode);
            Assert.Equal(Sentence(code) + (column == null ? string.Empty : " (" + column + ")"), error.PluginDetail);
            Assert.Equal(before, world.Platform.Fingerprint());
        }

        [Fact]
        public void the_first_violation_in_the_order_of_the_contract_decides_the_code()
        {
            var world = new TextWorld();
            for (int index = 0; index < TextLimits.OpenRequestsPerUser; index++)
            {
                world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
            }

            // One request that breaks every rule at once. Each rule that is put right
            // uncovers the next one.
            RowValues request = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.SchemaVersion, 2)
                .Set(TextColumns.Kind, RowKinds.Settings)
                .Set(TextColumns.Markdown, "x")
                .Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Other));
            Guid initiator = TextWorld.Other;
            world.Platform.KeyIndexActive = false;

            var seen = new List<string>();
            Func<string> attempt = () =>
            {
                string before = world.Platform.Fingerprint();
                FakeRequestError error = Assert.Throws<FakeRequestError>(
                    () => world.Platform.Create(TextWorld.Caller, request, initiator));
                Assert.Equal(before, world.Platform.Fingerprint());
                seen.Add(error.PluginCode);
                return error.PluginCode;
            };

            Assert.Equal(TextErrors.KeyIndexInactive, attempt());
            world.Platform.KeyIndexActive = true;
            Assert.Equal(TextErrors.ProtocolCaller, attempt());
            initiator = TextWorld.Caller;
            Assert.Equal(TextErrors.ProtocolVersion, attempt());
            request[TextColumns.SchemaVersion] = TextRules.SchemaVersion;
            Assert.Equal(TextErrors.ProtocolKind, attempt());
            request[TextColumns.Kind] = RowKinds.Request;
            Assert.Equal(TextErrors.ProtocolFields, attempt());
            request.Remove(TextColumns.Markdown);
            Assert.Equal(TextErrors.ProtocolOwner, attempt());
            request[TextColumns.Owner] = new RowRef("systemuser", TextWorld.Caller);
            Assert.Equal(TextErrors.LimitRequests, attempt());

            // The order that was seen is the order the contract writes down.
            Assert.Equal(TestData.Contract["errors"]["guardOrder"].Strings(), seen);

            // Dead rows do not count: ten minutes later the same request is taken.
            world.Platform.Advance(TimeSpan.FromMinutes(5));
            Guid id = world.Platform.Create(TextWorld.Caller, request);
            Assert.Equal(TextWorld.Caller, world.Platform.Row(id).OwnerId);
        }

        [Fact]
        public void the_state_of_the_key_index_is_kept_five_minutes_at_most_and_only_while_active()
        {
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            Assert.Contains("metadata.keyindex", world.Platform.AllCalls);
            int asked = Count(world.Platform.AllCalls, "metadata.keyindex");

            // Within the five minutes the guard does not ask again, also not when the
            // index has gone meanwhile.
            world.Platform.KeyIndexActive = false;
            world.Platform.Advance(HostMetadataCache.Lifetime - TimeSpan.FromSeconds(1));
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            Assert.Equal(asked, Count(world.Platform.AllCalls, "metadata.keyindex"));

            // After them it asks, and "not active" is never remembered.
            world.Platform.Advance(TimeSpan.FromSeconds(1));
            AssertRefused(world, TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead), TextErrors.KeyIndexInactive);
            AssertRefused(world, TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead), TextErrors.KeyIndexInactive);
            Assert.Equal(asked + 2, Count(world.Platform.AllCalls, "metadata.keyindex"));

            world.Platform.KeyIndexActive = true;
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            Assert.Equal(TextLimits.MetadataCacheMinutes, (int)HostMetadataCache.Lifetime.TotalMinutes);
        }

        [Fact]
        public void a_row_created_in_the_name_of_somebody_else_is_refused()
        {
            var world = new TextWorld();
            string before = world.Platform.Fingerprint();
            FakeRequestError error = Assert.Throws<FakeRequestError>(() => world.Platform.Create(
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead),
                TextWorld.Other));
            Assert.Equal(TextErrors.ProtocolCaller, error.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());
        }

        [Theory]
        [InlineData(2)]
        [InlineData(0)]
        [InlineData(null)]
        public void another_schema_version_or_none_is_refused(int? version)
        {
            var world = new TextWorld();
            RowValues request = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.SchemaVersion, version.HasValue ? (object)version.Value : null);
            AssertRefused(world, TextWorld.Caller, request, TextErrors.ProtocolVersion);
        }

        [Fact]
        public void a_client_cannot_create_a_row_that_is_no_request()
        {
            var world = new TextWorld(enabled: false);

            // The attack the guard is there for: a role holder writes the settings row
            // that would switch a column on, or a field state, a draft, the lock row.
            foreach (KeyValuePair<string, int> kind in RowKinds.All)
            {
                if (kind.Value == RowKinds.Request)
                {
                    continue;
                }

                string key = TextKeys.Settings(TextWorld.Table, TextWorld.Field);
                RowValues planted = new RowValues()
                    .Set(TextColumns.Key, key)
                    .Set(TextColumns.Name, key)
                    .Set(TextColumns.Kind, kind.Value)
                    .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                    .Set(TextColumns.RecordTable, TextWorld.Table)
                    .Set(TextColumns.SourceField, TextWorld.Field)
                    .Set(TextColumns.Data, "{\"enabled\":true}");
                AssertRefused(world, TextWorld.Caller, planted, TextErrors.ProtocolKind);
                AssertRefused(world, TextWorld.Admin, planted, TextErrors.ProtocolKind);
            }

            // No kind at all, and a request kind nobody knows.
            RowValues without = world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Kind, null);
            AssertRefused(world, TextWorld.Caller, without, TextErrors.ProtocolKind);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RequestKind, 141440099),
                TextErrors.ProtocolKind);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RequestKind, null),
                TextErrors.ProtocolKind);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RequestKind, "field.read"),
                TextErrors.ProtocolKind);
        }

        [Fact]
        public void system_alone_is_no_own_write_and_the_marker_alone_is_none_either()
        {
            var world = new TextWorld(enabled: false);
            string key = TextKeys.Settings(TextWorld.Table, TextWorld.Field);
            Func<RowValues> settings = () => new RowValues()
                .Set(TextColumns.Key, key)
                .Set(TextColumns.Name, key)
                .Set(TextColumns.Kind, RowKinds.Settings)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion)
                .Set(TextColumns.Data, "{\"enabled\":true}");
            var marked = new[] { new AncestorStep(TextColumns.Table, true) };

            // SYSTEM without a marked step above: foreign logic that runs as SYSTEM.
            AssertRefused(world, FakePlatform.SystemUserId, settings(), TextErrors.ProtocolKind);

            // The marker above, but not SYSTEM.
            StepCall asUser = FakePlatform.Call("Create", 10, TextWorld.Caller);
            asUser.Target = settings();
            asUser.Ancestors = marked;
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, asUser).PluginCode);

            // SYSTEM, and a step above that did not set the marker, or one of another table.
            StepCall unmarked = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            unmarked.Target = settings();
            unmarked.Ancestors = new[] { new AncestorStep(TextColumns.Table, false), new AncestorStep("account", true) };
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, unmarked).PluginCode);

            // Both together: the plug-in's own write. Between the write and the marked step
            // lie only contexts of the tool table: the stages of the write itself.
            StepCall own = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            own.Target = settings();
            own.Ancestors = new[] { new AncestorStep(TextColumns.Table, false), new AncestorStep(TextColumns.Table, true) };
            Assert.Null(world.Platform.Step(own).Code);

            StepCall direct = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            direct.Target = settings();
            direct.Ancestors = new[] { new AncestorStep(TextColumns.Table, true) };
            Assert.Null(world.Platform.Step(direct).Code);

            // What stands above the marked step does not matter.
            StepCall below = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            below.Target = settings();
            below.Ancestors = new[] { new AncestorStep(TextColumns.Table, true), new AncestorStep("account", false) };
            Assert.Null(world.Platform.Step(below).Code);

            // A context of another table between the write and the marked step: the write
            // was made by somebody further down the chain, not by the plug-in.
            StepCall through = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            through.Target = settings();
            through.Ancestors = new[] { new AncestorStep("account", false), new AncestorStep(TextColumns.Table, true) };
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, through).PluginCode);

            StepCall throughLater = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            throughLater.Target = settings();
            throughLater.Ancestors = new[]
            {
                new AncestorStep(TextColumns.Table, false),
                new AncestorStep("contact", false),
                new AncestorStep(TextColumns.Table, true),
            };
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, throughLater).PluginCode);

            // No context above at all, or none that is known.
            StepCall alone = FakePlatform.Call("Create", 10, FakePlatform.SystemUserId);
            alone.Target = settings();
            alone.Ancestors = null;
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, alone).PluginCode);

            // The same holds for changing and deleting.
            FakeRow row = world.Settings("{\"enabled\":true}");
            foreach (string message in new[] { "Update", "Delete" })
            {
                StepCall foreign = FakePlatform.Call(message, 10, FakePlatform.SystemUserId);
                foreign.TargetId = row.Id;
                foreign.Target = new RowValues().Set(TextColumns.Data, "{}");
                Assert.Equal(
                    message == "Update" ? TextErrors.ProtocolWrite : TextErrors.ProtocolDelete,
                    StepRefused(world, foreign).PluginCode);

                StepCall userWithMarker = FakePlatform.Call(message, 10, TextWorld.Admin);
                userWithMarker.TargetId = row.Id;
                userWithMarker.Target = new RowValues().Set(TextColumns.Data, "{}");
                userWithMarker.Ancestors = marked;
                Assert.Equal(
                    message == "Update" ? TextErrors.ProtocolWrite : TextErrors.ProtocolDelete,
                    StepRefused(world, userWithMarker).PluginCode);

                StepCall ownWrite = FakePlatform.Call(message, 10, FakePlatform.SystemUserId);
                ownWrite.TargetId = row.Id;
                ownWrite.Target = new RowValues().Set(TextColumns.Data, "{}");
                ownWrite.Ancestors = marked;
                Assert.Null(world.Platform.Step(ownWrite).Code);
            }

            Assert.Equal(TextRules.OwnWriteVariable, TestData.Contract["ownWrites"]["sharedVariable"].AsString());
        }

        public static IEnumerable<object[]> FieldViolations()
        {
            foreach (string name in Violations().Keys)
            {
                yield return new object[] { name };
            }
        }

        [Theory]
        [MemberData(nameof(FieldViolations))]
        public void a_violation_of_list_form_or_range_names_its_column(string name)
        {
            var world = new TextWorld();
            KeyValuePair<string, Func<TextWorld, RowValues>> violation = Violations()[name];
            AssertRefused(world, TextWorld.Admin, violation.Value(world), TextErrors.ProtocolFields, violation.Key);
        }

        /// <summary>Name of the case, the column the message must name, and the request.</summary>
        private static Dictionary<string, KeyValuePair<string, Func<TextWorld, RowValues>>> Violations()
        {
            var all = new Dictionary<string, KeyValuePair<string, Func<TextWorld, RowValues>>>(StringComparer.Ordinal);
            Action<string, string, Func<TextWorld, RowValues>> add = (name, column, build) =>
                all.Add(name, new KeyValuePair<string, Func<TextWorld, RowValues>>(column, build));
            string longName = new string('a', TextKeys.NameMaxLength + 1);
            const string hash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

            // Outside the positive list.
            add("input of another kind", TextColumns.Markdown, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Markdown, "x"));
            add("status preset", TextColumns.RequestStatus, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RequestStatus, RequestStatuses.Done));
            add("code preset", TextColumns.ErrorCode, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.ErrorCode, "X"));
            add("result preset", TextColumns.Result, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Result, "{}"));
            add("expiry preset", TextColumns.ExpiresOn, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.ExpiresOn, w.Now.AddYears(5)));
            add("saved on preset", TextColumns.SavedOn, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.SavedOn, w.Now));
            add("actor preset", TextColumns.ActorUserId, w => w.SaveDraft("a", "a").Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Other)));
            add("size preset", TextColumns.Size, w => w.SaveDraft("a", "a").Set(TextColumns.Size, 0));
            add("state code", "statecode", w => w.RecordRequest(RequestKinds.FieldRead).Set("statecode", 1));
            add("created by", "createdby", w => w.RecordRequest(RequestKinds.FieldRead).Set("createdby", new RowRef("systemuser", FakePlatform.SystemUserId)));
            add("created on override", "overriddencreatedon", w => w.RecordRequest(RequestKinds.FieldRead).Set("overriddencreatedon", w.Now.AddDays(-30)));
            add("business unit", "owningbusinessunit", w => w.RecordRequest(RequestKinds.FieldRead).Set("owningbusinessunit", new RowRef("businessunit", Guid.NewGuid())));
            add("input for cleanup", TextColumns.RecordTable, w => w.Request(RequestKinds.CleanupRun).Set(TextColumns.RecordTable, TextWorld.Table));
            add("the first off the list by name", "createdby", w => w.RecordRequest(RequestKinds.FieldRead)
                .Set("statecode", 1).Set("createdby", new RowRef("systemuser", TextWorld.Caller)).Set(TextColumns.RecordId, "x"));

            // Id, key and name name one request id.
            add("no id", TextColumns.PrimaryId, w => WithoutId(w.RecordRequest(RequestKinds.FieldRead)));
            add("empty id", TextColumns.PrimaryId, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.PrimaryId, Guid.Empty));
            add("id as text", TextColumns.PrimaryId, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.PrimaryId, TextWorld.RecordId));
            add("id of another request", TextColumns.Key, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.PrimaryId, new Guid(TextWorld.DraftId)));
            add("key of a service row", TextColumns.Key, w => w.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.Key, TextKeys.Settings(TextWorld.Table, TextWorld.Field))
                .Set(TextColumns.Name, TextKeys.Settings(TextWorld.Table, TextWorld.Field)));
            add("key of the lock row", TextColumns.Key, w => w.Request(RequestKinds.CleanupRun)
                .Set(TextColumns.Key, CleanupSpecs.LockKey).Set(TextColumns.Name, CleanupSpecs.LockKey));
            add("key in capitals", TextColumns.Key, w => Upper(w.RecordRequest(RequestKinds.FieldRead), TextColumns.Key));
            add("no key", TextColumns.Key, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Key, null));
            add("empty key", TextColumns.Key, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Key, string.Empty));
            add("another name", TextColumns.Name, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Name, "Anfrage"));
            add("no name", TextColumns.Name, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Name, null));

            // Required inputs. An attribute with the value null fulfils nothing.
            add("required missing", TextColumns.RecordId, w => w.ColumnRequest(RequestKinds.FieldRead));
            add("required null", TextColumns.SourceField, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.SourceField, null));
            add("required empty", TextColumns.RecordTable, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, string.Empty));
            add("hash missing", TextColumns.PlainHash, w => w.SaveDraft("a", "a").Set(TextColumns.PlainHash, null));
            add("sequence missing", TextColumns.Sequence, w => w.SaveDraft("a", "a").Set(TextColumns.Sequence, null));
            add("rules version missing", TextColumns.RulesVersion, w => w.SaveDraft("a", "a").Set(TextColumns.RulesVersion, null));
            add("settings missing", TextColumns.Data, w => w.ColumnRequest(RequestKinds.SettingsSave));
            add("record and draft", TextColumns.RecordId, w => w.SaveDraft("a", "a").Set(TextColumns.DraftId, TextWorld.DraftId));
            add("neither record nor draft", TextColumns.RecordId, w => w.SaveDraft("a", "a").Set(TextColumns.RecordId, null));
            add("draft id missing for bind", TextColumns.DraftId, w => w.RecordRequest(RequestKinds.DraftBind));

            // Forms.
            add("table in capitals", TextColumns.RecordTable, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "Account"));
            add("table begins with a digit", TextColumns.RecordTable, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "1account"));
            add("table with a bar", TextColumns.RecordTable, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "account|x"));
            add("table too long", TextColumns.RecordTable, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, longName));
            add("column with a wildcard", TextColumns.SourceField, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.SourceField, "descr%"));
            add("column as a number", TextColumns.SourceField, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.SourceField, 5));
            add("record id in capitals", TextColumns.RecordId, w => Upper(w.RecordRequest(RequestKinds.FieldRead), TextColumns.RecordId));
            add("record id in braces", TextColumns.RecordId, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordId, "{" + TextWorld.RecordId + "}"));
            add("record id as a guid", TextColumns.RecordId, w => w.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordId, new Guid(TextWorld.RecordId)));
            add("draft id no id", TextColumns.DraftId, w => w.SaveUnboundDraft("a", "a", "nicht-eine-id"));
            add("hash too short", TextColumns.PlainHash, w => w.SaveDraft("a", "a").Set(TextColumns.PlainHash, hash.Substring(1)));
            add("hash in capitals", TextColumns.PlainHash, w => w.SaveDraft("a", "a").Set(TextColumns.PlainHash, hash.ToUpperInvariant()));
            add("hash not hex", TextColumns.PlainHash, w => w.SaveDraft("a", "a").Set(TextColumns.PlainHash, "g" + hash.Substring(1)));

            // Ranges.
            add("sequence zero", TextColumns.Sequence, w => w.SaveDraft("a", "a", 0));
            add("sequence negative", TextColumns.Sequence, w => w.SaveDraft("a", "a", -1));
            add("sequence as text", TextColumns.Sequence, w => w.SaveDraft("a", "a").Set(TextColumns.Sequence, "1"));
            add("sequence of an unknown type", TextColumns.Sequence, w => w.SaveDraft("a", "a").Set(TextColumns.Sequence, ForeignValue.Instance));
            add("base version zero", TextColumns.Version, w => w.SaveDraft("a", "a").Set(TextColumns.Version, 0));
            add("commit version zero", TextColumns.Version, w => w.Commit().Set(TextColumns.Version, 0));
            add("settings version zero", TextColumns.Version, w => w.SaveSettings("{}").Set(TextColumns.Version, 0));
            add("rules version zero", TextColumns.RulesVersion, w => w.SaveDraft("a", "a").Set(TextColumns.RulesVersion, 0));
            add("rules version too high", TextColumns.RulesVersion, w => w.SaveDraft("a", "a")
                .Set(TextColumns.RulesVersion, Contract.Column(TextColumns.RulesVersion).MaxValue.Value + 1));
            add("markdown longer than the column", TextColumns.Markdown, w => w.SaveDraft("a", "a")
                .Set(TextColumns.Markdown, new string('x', Contract.Column(TextColumns.Markdown).MaxLength.Value + 1)));

            // The form of ayonto_data that shows at the row alone.
            add("data no json", TextColumns.Data, w => w.SaveSettings("enabled"));
            add("data a list", TextColumns.Data, w => w.SaveSettings("[]"));
            add("data cut off", TextColumns.Data, w => w.SaveSettings("{\"enabled\":true"));
            add("data two values", TextColumns.Data, w => w.SaveSettings("{}{}"));
            add("data a text", TextColumns.Data, w => w.SaveSettings("\"x\""));
            add("data as a number", TextColumns.Data, w => w.SaveSettings("{}").Set(TextColumns.Data, 1));
            add("directory missing", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, "{}"));
            add("directory with a neighbour", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, "{\"directory\":[],\"x\":1}"));
            add("directory no list", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, "{\"directory\":{}}"));
            add("entry with a third member", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entry("\"name\":\"A\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\",\"x\":1")));
            add("entry without a name", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entry("\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"")));
            add("entry with an empty name", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entry("\"name\":\"\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"")));
            add("entry with a long name", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entry("\"name\":\"" + new string('n', 201) + "\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"")));
            add("entry with no user id", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entry("\"name\":\"A\",\"userId\":\"x\"")));
            add("entry no object", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, "{\"directory\":[\"A\"]}"));
            add("too many entries", TextColumns.Data, w => w.SaveDraft("a", "a").Set(TextColumns.Data, Entries(TextLimits.DirectoryMaxEntries + 1)));
            return all;
        }

        [Theory]
        [InlineData("a", true)]
        [InlineData("account", true)]
        [InlineData("new_table9", true)]
        [InlineData("z9_", true)]
        [InlineData("9table", false)]
        [InlineData("_table", false)]
        [InlineData("Account", false)]
        [InlineData("acc ount", false)]
        [InlineData("acc-ount", false)]
        [InlineData("acc|ount", false)]
        [InlineData("konto\u00e4", false)]
        [InlineData("", false)]
        [InlineData(null, false)]
        public void a_logical_name_is_lower_case_and_begins_with_a_letter(string name, bool valid)
        {
            // The form of the contract (§3): ^[a-z][a-z0-9_]{0,127}$
            Assert.Equal(valid, TextKeys.IsName(name));
            Assert.Equal(valid, name != null && System.Text.RegularExpressions.Regex.IsMatch(name, "^[a-z][a-z0-9_]{0,127}$"));
        }

        [Fact]
        public void a_logical_name_has_128_characters_at_most()
        {
            Assert.Equal(128, TextKeys.NameMaxLength);
            Assert.Equal(TextKeys.NameMaxLength, Contract.Column(TextColumns.RecordTable).MaxLength.Value);
            Assert.Equal(TextKeys.NameMaxLength, Contract.Column(TextColumns.SourceField).MaxLength.Value);
            Assert.True(TextKeys.IsName("a" + new string('b', TextKeys.NameMaxLength - 1)));
            Assert.False(TextKeys.IsName("a" + new string('b', TextKeys.NameMaxLength)));
        }

        [Fact]
        public void the_largest_directory_the_contract_allows_passes_the_guard()
        {
            var world = new TextWorld();
            string data = Entries(TextLimits.DirectoryMaxEntries);
            Assert.True(data.Length <= TextLimits.DraftDataMaxLength);
            world.Send(TextWorld.Caller, world.SaveDraft("a", "a").Set(TextColumns.Data, data)).AssertDone();
            Assert.Equal(data, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Data));

            // The length limit of the directory holds beside the count.
            string longData = "{\"directory\":[" + new string(' ', TextLimits.DraftDataMaxLength) + "]}";
            AssertRefused(
                world,
                TextWorld.Caller,
                world.SaveDraft("b", "b", 2).Set(TextColumns.Data, longData),
                TextErrors.ProtocolFields,
                TextColumns.Data);
        }

        [Fact]
        public void an_attribute_with_the_value_null_counts_as_not_set()
        {
            var world = new TextWorld();
            RowValues request = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.Markdown, null)
                .Set(TextColumns.RequestStatus, null)
                .Set(TextColumns.Result, null)
                .Set(TextColumns.DraftId, null)
                .Set("statecode", null)
                .Set("overriddencreatedon", null)
                .Set(TextColumns.Owner, null);
            world.Send(TextWorld.Caller, request).AssertDone();

            // It violates nothing, and it fulfils nothing either.
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordId, null).Set(TextColumns.Markdown, null),
                TextErrors.ProtocolFields,
                TextColumns.RecordId);
        }

        [Fact]
        public void a_name_that_is_no_column_name_is_not_repeated_in_the_message()
        {
            var world = new TextWorld();
            const string name = "Frau Beispiel <geheim>";
            FakeRequestError error = world.Refused(
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(name, "x"));
            Assert.Equal(TextErrors.ProtocolFields, error.PluginCode);
            Assert.Equal(Sentence(TextErrors.ProtocolFields), error.PluginDetail);
            Assert.DoesNotContain("Beispiel", error.Message);
            foreach (string line in world.Platform.Trace)
            {
                Assert.DoesNotContain("Beispiel", line);
            }
        }

        [Fact]
        public void the_row_belongs_to_the_caller_and_to_nobody_else()
        {
            var world = new TextWorld();
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Other)),
                TextErrors.ProtocolOwner);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Owner, new RowRef("systemuser", FakePlatform.SystemUserId)),
                TextErrors.ProtocolOwner);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Owner, new RowRef("team", TextWorld.Caller)),
                TextErrors.ProtocolOwner);
            AssertRefused(
                world,
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Owner, ForeignValue.Instance),
                TextErrors.ProtocolOwner);

            TextAnswer own = world.Send(
                TextWorld.Caller,
                world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Caller)));
            own.AssertDone();
            Assert.Equal(TextWorld.Caller, world.Platform.Row(own.Id).OwnerId);
            Assert.Equal(TextWorld.Caller, world.Platform.Row(own.Id).CreatedBy);
        }

        [Fact]
        public void a_request_under_an_id_that_exists_fails_without_a_code_and_without_an_effect()
        {
            var world = new TextWorld();
            RowValues save = world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":9}}");
            world.Send(TextWorld.Admin, save).AssertDone();
            Assert.Equal(2, world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Values.Number(TextColumns.Version));

            // The same request once more: the plug-in works on it, the platform then has
            // no place for the row, and everything the second attempt did is gone.
            string before = world.Platform.Fingerprint();
            FakeRequestError second = world.Refused(TextWorld.Admin, save);
            Assert.Null(second.PluginCode);
            Assert.DoesNotContain("AYONTO_TEXT", second.Message);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Equal(2, world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Values.Number(TextColumns.Version));

            // An id somebody chose in advance: the one of a service row. Key and name have
            // to name it, and then the row cannot be stored a second time.
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            string key = TextKeys.Request(TextKeys.IdText(settings.Id));
            RowValues preset = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.PrimaryId, settings.Id)
                .Set(TextColumns.Key, key)
                .Set(TextColumns.Name, key);
            FakeRequestError taken = world.Refused(TextWorld.Caller, preset);
            Assert.Null(taken.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());
        }

        [Fact]
        public void nobody_changes_a_row_not_even_its_owner_or_an_administrator()
        {
            var world = new TextWorld();
            TextAnswer request = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            world.Platform.User(TextWorld.Caller).Privileges.Add(FakePlatform.WritePrivilege);
            string before = world.Platform.Fingerprint();

            Action<Action> refused = change =>
            {
                FakeRequestError error = Assert.Throws<FakeRequestError>(change);
                Assert.Equal(TextErrors.ProtocolWrite, error.PluginCode);
                Assert.Equal(Sentence(TextErrors.ProtocolWrite), error.PluginDetail);
                Assert.Equal(before, world.Platform.Fingerprint());
            };

            // The own request: a result or a status of one's own making.
            refused(() => world.Platform.Update(
                TextWorld.Caller,
                request.Id,
                new RowValues().Set(TextColumns.RequestStatus, RequestStatuses.Done).Set(TextColumns.Result, "{}")));
            refused(() => world.Platform.Update(
                TextWorld.Caller,
                request.Id,
                new RowValues().Set(TextColumns.ExpiresOn, world.Now.AddYears(1))));

            // A service row, by the administration.
            refused(() => world.Platform.Update(
                TextWorld.Admin,
                settings.Id,
                new RowValues().Set(TextColumns.Data, "{\"enabled\":false}")));

            // Assigning and a change of state are changes too.
            refused(() => world.Platform.Assign(TextWorld.Caller, request.Id, TextWorld.Other));
            refused(() => world.Platform.Assign(TextWorld.Admin, settings.Id, TextWorld.Admin));
            refused(() => world.Platform.Update(TextWorld.Caller, request.Id, new RowValues().Set("statecode", 1)));

            // A change without any column, and one in the name of somebody else.
            refused(() => world.Platform.Update(TextWorld.Caller, request.Id, new RowValues()));
            refused(() => world.Platform.Update(TextWorld.Caller, request.Id, new RowValues(), TextWorld.Other));
        }

        [Fact]
        public void only_the_own_request_and_dead_rows_can_be_deleted()
        {
            var world = new TextWorld();
            world.Platform.User(TextWorld.Admin).Privileges.Add(FakePlatform.DeletePrivilege);
            TextAnswer own = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            TextAnswer foreign = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            FakeRow draft = world.Draft(TextWorld.Caller, "a", "a");
            FakeRow planted = world.Draft(TextWorld.Other, "b", "b", owner: TextWorld.Other);
            FakeRow noExpiry = world.OldRequest(TextWorld.Stranger, null);
            string before = world.Platform.Fingerprint();

            Action<Action> refused = delete =>
            {
                FakeRequestError error = Assert.Throws<FakeRequestError>(delete);
                Assert.Equal(TextErrors.ProtocolDelete, error.PluginCode);
                Assert.Equal(before, world.Platform.Fingerprint());
            };

            // Foreign rows: the request of somebody else, service rows, also for the
            // administration, and also a row one planted oneself.
            refused(() => world.Platform.Delete(TextWorld.Caller, foreign.Id));
            refused(() => world.Platform.Delete(TextWorld.Admin, foreign.Id));
            refused(() => world.Platform.Delete(TextWorld.Admin, settings.Id));
            refused(() => world.Platform.Delete(TextWorld.Caller, draft.Id));
            refused(() => world.Platform.Delete(TextWorld.Other, planted.Id));
            refused(() => world.Platform.DeleteByKey(TextWorld.Admin, settings.Key));
            refused(() => world.Platform.DeleteByKey(TextWorld.Caller, CleanupSpecs.LockKey));
            refused(() => world.Platform.Delete(FakePlatform.SystemUserId, settings.Id));

            // A request without an expiry that is not one's own, a row that does not
            // exist, the own request in the name of somebody else.
            refused(() => world.Platform.Delete(TextWorld.Caller, noExpiry.Id));
            refused(() => world.Platform.Delete(TextWorld.Caller, Guid.NewGuid()));
            refused(() => world.Platform.Delete(TextWorld.Caller, own.Id, TextWorld.Other));

            // The own request goes, by id or by key.
            world.Platform.Delete(TextWorld.Caller, own.Id);
            Assert.Null(world.Platform.Row(own.Id));
            world.Platform.DeleteByKey(TextWorld.Other, world.Platform.Row(foreign.Id).Key);
            Assert.Null(world.Platform.Row(foreign.Id));
        }

        [Fact]
        public void a_dead_row_can_be_deleted_from_the_moment_its_expiry_is_reached()
        {
            var world = new TextWorld();
            world.Platform.User(TextWorld.Admin).Privileges.Add(FakePlatform.DeletePrivilege);
            FakeRow draft = world.Draft(TextWorld.Caller, "a", "a", expiresOn: world.Now.AddSeconds(1));
            FakeRow request = world.OldRequest(TextWorld.Other, world.Now.AddSeconds(1));

            // One second before: alive.
            Assert.Equal(
                TextErrors.ProtocolDelete,
                Assert.Throws<FakeRequestError>(() => world.Platform.Delete(FakePlatform.SystemUserId, draft.Id)).PluginCode);

            world.Platform.Advance(TimeSpan.FromSeconds(1));

            // The step lets a dead row go. Whether the platform does is its own matter: a
            // role holder deletes only rows of his own.
            FakeRequestError notMine = Assert.Throws<FakeRequestError>(() => world.Platform.Delete(TextWorld.Caller, draft.Id));
            Assert.Null(notMine.PluginCode);
            Assert.NotNull(world.Platform.Row(draft.Id));

            // A delete job that runs as SYSTEM, without any step of the plug-in above it.
            world.Platform.Delete(FakePlatform.SystemUserId, draft.Id);
            Assert.Null(world.Platform.Row(draft.Id));
            world.Platform.Delete(TextWorld.Other, request.Id);
            Assert.Null(world.Platform.Row(request.Id));
        }

        [Fact]
        public void nothing_is_ever_restored()
        {
            var world = new TextWorld();
            TextAnswer own = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            world.Platform.Delete(TextWorld.Caller, own.Id);
            string before = world.Platform.Fingerprint();

            FakeRequestError error = Assert.Throws<FakeRequestError>(() => world.Platform.Restore(TextWorld.Caller, own.Id));
            Assert.Equal(TextErrors.ProtocolRestore, error.PluginCode);
            Assert.Equal(
                TextErrors.ProtocolRestore,
                Assert.Throws<FakeRequestError>(() => world.Platform.Restore(TextWorld.Admin, own.Id)).PluginCode);
            Assert.Null(world.Platform.Row(own.Id));
            Assert.Equal(before, world.Platform.Fingerprint());

            // Without exception: not even for the plug-in's own identity.
            StepCall asPlugin = FakePlatform.Call("Restore", 10, FakePlatform.SystemUserId);
            asPlugin.TargetId = own.Id;
            asPlugin.Ancestors = new[] { new AncestorStep(TextColumns.Table, true) };
            Assert.Equal(TextErrors.ProtocolRestore, StepRefused(world, asPlugin).PluginCode);
        }

        [Fact]
        public void a_registration_the_contract_does_not_name_is_refused()
        {
            var world = new TextWorld();
            var known = new HashSet<string>(StringComparer.Ordinal);
            foreach (TestJson step in TestData.InstalledContract["steps"].Items)
            {
                string mode = step["mode"].AsString();
                Assert.True(mode == "synchronous" || mode == "asynchronous", "a mode nobody knows: " + mode);
                known.Add(
                    step["message"].AsString() + "|" + step["stage"].AsInt() + "|" + (mode == "synchronous" ? 0 : 1)
                    + "|" + step["table"].AsString());
            }

            Assert.Equal(7, known.Count);
            int refused = 0;
            string before = world.Platform.Fingerprint();
            foreach (string message in new[] { "Create", "Update", "Delete", "Restore", "Retrieve", "RetrieveMultiple", "Assign", "Upsert", "create", null })
            {
                foreach (int stage in new[] { 10, 20, 30, 40, 0 })
                {
                    foreach (int mode in new[] { 0, 1 })
                    {
                        foreach (string table in new[] { TextColumns.Table, "account", "ayonto_mention", null })
                        {
                            if (known.Contains(message + "|" + stage + "|" + mode + "|" + table))
                            {
                                continue;
                            }

                            StepCall call = FakePlatform.Call(message, stage, TextWorld.Caller);
                            call.Mode = mode;
                            call.Table = table;
                            call.Target = world.RecordRequest(RequestKinds.FieldRead);
                            FakeRequestError error = StepRefused(world, call);
                            Assert.Equal(TextErrors.Internal, error.PluginCode);
                            Assert.IsType<RegistrationNotInContractException>(error.InnerException.InnerException);
                            refused++;
                        }
                    }
                }
            }

            Assert.Equal((10 * 5 * 2 * 4) - known.Count, refused);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Contains("ayonto_text step=none", world.Platform.Trace[world.Platform.Trace.Count - 1]);
            Assert.Contains("type=RegistrationNotInContractException", world.Platform.Trace[world.Platform.Trace.Count - 1]);
        }

        [Fact]
        public void processing_does_nothing_for_rows_that_are_no_request_and_checks_again_what_it_relies_on()
        {
            var world = new TextWorld();
            string before = world.Platform.Fingerprint();

            // A row of another kind reaches stage 20 only past the guard. Then nothing happens.
            StepCall other = FakePlatform.Call("Create", 20, TextWorld.Caller);
            other.Target = new RowValues().Set(TextColumns.Kind, RowKinds.Settings).Set(TextColumns.Data, "{\"enabled\":true}");
            Assert.Null(world.Platform.Step(other).RequestKind);
            Assert.False(other.Target.Has(TextColumns.RequestStatus));

            // A request that did not pass the guard, with what processing leans on broken.
            StepCall inTheNameOf = FakePlatform.Call("Create", 20, TextWorld.Caller);
            inTheNameOf.InitiatingUserId = TextWorld.Other;
            inTheNameOf.Target = world.RecordRequest(RequestKinds.FieldRead);
            Assert.Equal(TextErrors.ProtocolCaller, StepRefused(world, inTheNameOf).PluginCode);

            StepCall malformed = FakePlatform.Call("Create", 20, TextWorld.Caller);
            malformed.Target = world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "x|y");
            FakeRequestError fields = StepRefused(world, malformed);
            Assert.Equal(TextErrors.ProtocolFields, fields.PluginCode);
            Assert.Equal(Sentence(TextErrors.ProtocolFields) + " (" + TextColumns.RecordTable + ")", fields.PluginDetail);

            StepCall unknown = FakePlatform.Call("Create", 20, TextWorld.Caller);
            unknown.Target = world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RequestKind, 5);
            Assert.Equal(TextErrors.ProtocolKind, StepRefused(world, unknown).PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());

            // The attributes the platform adds before stage 20 are no violation there.
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
        }

        [Fact]
        public void the_id_of_a_write_comes_as_an_attribute_or_with_the_target_and_two_that_differ_are_none()
        {
            var id = new Guid("0f000000-0000-4000-8000-0000000000aa");
            var other = new Guid("0f000000-0000-4000-8000-0000000000bb");

            // With the target alone, as an attribute alone, as both and the same.
            Assert.Equal(id, StepCall.TargetWithId(new RowValues().Set(TextColumns.Kind, RowKinds.Request), id)[TextColumns.PrimaryId]);
            Assert.Equal(id, StepCall.TargetWithId(new RowValues().Set(TextColumns.PrimaryId, id), Guid.Empty)[TextColumns.PrimaryId]);
            Assert.Equal(id, StepCall.TargetWithId(new RowValues().Set(TextColumns.PrimaryId, id), id)[TextColumns.PrimaryId]);

            // Two that differ, or an attribute that is no id beside one that is.
            Assert.Same(ForeignValue.Instance, StepCall.TargetWithId(new RowValues().Set(TextColumns.PrimaryId, other), id)[TextColumns.PrimaryId]);
            Assert.Same(ForeignValue.Instance, StepCall.TargetWithId(new RowValues().Set(TextColumns.PrimaryId, TextWorld.Id(id)), id)[TextColumns.PrimaryId]);

            // Neither, and no attributes at all.
            Assert.Null(StepCall.TargetWithId(new RowValues(), Guid.Empty)[TextColumns.PrimaryId]);
            Assert.Null(StepCall.TargetWithId(null, Guid.Empty)[TextColumns.PrimaryId]);
            Assert.Equal(id, StepCall.TargetWithId(null, id)[TextColumns.PrimaryId]);

            // The other attributes stay as they are.
            RowValues kept = StepCall.TargetWithId(new RowValues().Set(TextColumns.Key, "q|x").Set(TextColumns.PrimaryId, other), id);
            Assert.Equal("q|x", kept.Text(TextColumns.Key));

            // The guard refuses a row whose two ids differ, and names the column.
            var world = new TextWorld();
            RowValues request = world.RecordRequest(RequestKinds.FieldRead);
            StepCall call = FakePlatform.Call("Create", 10, TextWorld.Caller);
            call.Target = StepCall.TargetWithId(request, other);
            FakeRequestError refused = StepRefused(world, call);
            Assert.Equal(TextErrors.ProtocolFields, refused.PluginCode);
            Assert.Equal(Sentence(TextErrors.ProtocolFields) + " (" + TextColumns.PrimaryId + ")", refused.PluginDetail);
        }

        [Fact]
        public void id_key_and_name_name_one_request_id_and_a_request_in_which_they_differ_is_refused()
        {
            // The shared scenarios cannot express this violation: who runs a scenario
            // chooses the request id (contract §6.13). So it has its test here.
            var world = new TextWorld();
            var other = new Guid("0b000000-0000-4000-8000-00000000b0b0");
            string otherKey = TextKeys.Request(TextWorld.Id(other));
            Func<RowValues> request = () => world.RecordRequest(RequestKinds.FieldRead);

            // One of the three names another request than the two others.
            AssertRefused(world, TextWorld.Caller, request().Set(TextColumns.PrimaryId, other), TextErrors.ProtocolFields, TextColumns.Key);
            AssertRefused(world, TextWorld.Caller, request().Set(TextColumns.Key, otherKey), TextErrors.ProtocolFields, TextColumns.Key);
            AssertRefused(world, TextWorld.Caller, request().Set(TextColumns.Name, otherKey), TextErrors.ProtocolFields, TextColumns.Name);

            // Two agree with each other and not with the third.
            AssertRefused(
                world,
                TextWorld.Caller,
                request().Set(TextColumns.Key, otherKey).Set(TextColumns.Name, otherKey),
                TextErrors.ProtocolFields,
                TextColumns.Key);
            AssertRefused(
                world,
                TextWorld.Caller,
                request().Set(TextColumns.PrimaryId, other).Set(TextColumns.Key, otherKey),
                TextErrors.ProtocolFields,
                TextColumns.Name);
            AssertRefused(
                world,
                TextWorld.Caller,
                request().Set(TextColumns.PrimaryId, other).Set(TextColumns.Name, otherKey),
                TextErrors.ProtocolFields,
                TextColumns.Key);
            Assert.Null(world.Platform.Row(other));
            Assert.Null(world.Platform.RowByKey(otherKey));

            // All three name the one id: the request is taken, under that id.
            TextAnswer taken = world.Send(
                TextWorld.Caller,
                request().Set(TextColumns.PrimaryId, other).Set(TextColumns.Key, otherKey).Set(TextColumns.Name, otherKey));
            taken.AssertDone();
            Assert.Equal(other, taken.Id);
            Assert.Equal(otherKey, world.Platform.Row(other).Key);
            Assert.Equal(otherKey, world.Platform.Row(other).Values.Text(TextColumns.Name));
        }

        [Fact]
        public void every_code_of_an_exception_leaves_at_the_messages_the_contract_names()
        {
            const string create = "Create";
            const string update = "Update";
            const string delete = "Delete";
            const string restore = "Restore";
            const string retrieve = "Retrieve";

            // What the contract says: per code the messages at which it is raised (§6.12).
            var named = new SortedSet<string>(StringComparer.Ordinal);
            var messages = new SortedSet<string>(StringComparer.Ordinal);
            foreach (TestJson error in TestData.Contract["errors"]["guard"].Items)
            {
                Assert.NotEmpty(error["raisedOn"].Items);
                foreach (string message in error["raisedOn"].Strings())
                {
                    messages.Add(message);
                    Assert.True(named.Add(error["code"].AsString() + " at " + message), error["code"].AsString() + " names a message twice");
                }
            }

            var registered = new SortedSet<string>(StringComparer.Ordinal);
            foreach (TestJson step in TestData.Contract["steps"].Items)
            {
                registered.Add(step["message"].AsString());
            }

            Assert.Equal(registered, messages);
            Assert.Equal(new[] { create, delete, restore, retrieve, update }, messages);

            // What the plug-in does: one call per code and message that ends with it.
            var shown = new SortedSet<string>(StringComparer.Ordinal);
            Action<string, string, Func<TextWorld, Action>> show = (code, message, arrange) =>
            {
                var world = new TextWorld();
                Action call = arrange(world);
                FakeRequestError error = Assert.Throws<FakeRequestError>(call);
                Assert.Equal(code, error.PluginCode);
                Assert.True(shown.Add(code + " at " + message), code + " at " + message + " is shown twice");
            };
            Func<TextWorld, RowValues> read = world => world.RecordRequest(RequestKinds.FieldRead);
            Func<string, StepCall> notInContract = message =>
            {
                // A stage of that message the contract registers nothing for.
                StepCall call = FakePlatform.Call(message, 30, TextWorld.Caller);
                Assert.Null(Contract.Step(call.Message, call.Stage, call.Mode, call.Table));
                return call;
            };

            show(TextErrors.KeyIndexInactive, create, world =>
            {
                world.Platform.KeyIndexActive = false;
                return () => world.Platform.Create(TextWorld.Caller, read(world));
            });
            show(TextErrors.ProtocolCaller, create, world => () => world.Platform.Create(TextWorld.Caller, read(world), TextWorld.Other));
            show(TextErrors.ProtocolVersion, create, world =>
                () => world.Platform.Create(TextWorld.Caller, read(world).Set(TextColumns.SchemaVersion, TextRules.SchemaVersion + 1)));
            show(TextErrors.ProtocolKind, create, world =>
                () => world.Platform.Create(TextWorld.Caller, read(world).Set(TextColumns.Kind, RowKinds.Settings)));
            show(TextErrors.ProtocolFields, create, world =>
                () => world.Platform.Create(TextWorld.Caller, read(world).Set(TextColumns.Markdown, "x")));
            show(TextErrors.ProtocolOwner, create, world =>
                () => world.Platform.Create(TextWorld.Caller, read(world).Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Other))));
            show(TextErrors.LimitRequests, create, world =>
            {
                for (int index = 0; index < TextLimits.OpenRequestsPerUser; index++)
                {
                    world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
                }

                return () => world.Platform.Create(TextWorld.Caller, read(world));
            });
            show(TextErrors.ConcurrentUpdate, create, world =>
            {
                // Another request writes the field state between the read and the write of this one.
                FakeRow state = world.FieldState("alt", TextWorld.Plain, 5);
                world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1, 5);
                bool ran = false;
                world.Platform.BeforeCall = service =>
                {
                    if (!ran && service.StartsWith("rows.update fieldstate", StringComparison.Ordinal))
                    {
                        ran = true;
                        world.Platform.AsPlugin(TextWorld.Other, services =>
                        {
                            services.Rows.UpdateLocking(state.Id, new RowValues().Set(TextColumns.SavedOn, world.Now));
                            return 0;
                        });
                    }
                };
                return () => world.Platform.Create(TextWorld.Caller, world.Commit(5, 1));
            });
            show(TextErrors.Internal, create, world =>
            {
                world.Platform.FailWhen = service => true;
                return () => world.Platform.Create(TextWorld.Caller, read(world));
            });

            show(TextErrors.ProtocolWrite, update, world =>
            {
                TextAnswer own = world.Send(TextWorld.Caller, read(world));
                return () => world.Platform.Update(TextWorld.Caller, own.Id, new RowValues().Set(TextColumns.Result, "{}"));
            });
            show(TextErrors.Internal, update, world => () => world.Platform.Step(notInContract(update)));

            show(TextErrors.ProtocolDelete, delete, world =>
            {
                TextAnswer foreign = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
                world.Platform.User(TextWorld.Caller).Privileges.Add(FakePlatform.DeletePrivilege);
                return () => world.Platform.Delete(TextWorld.Caller, foreign.Id);
            });
            show(TextErrors.Internal, delete, world =>
            {
                TextAnswer own = world.Send(TextWorld.Caller, read(world));
                world.Platform.FailWhen = service => true;
                return () => world.Platform.Delete(TextWorld.Caller, own.Id);
            });

            show(TextErrors.ProtocolRestore, restore, world =>
            {
                TextAnswer own = world.Send(TextWorld.Caller, read(world));
                world.Platform.Delete(TextWorld.Caller, own.Id);
                return () => world.Platform.Restore(TextWorld.Caller, own.Id);
            });
            show(TextErrors.Internal, restore, world => () => world.Platform.Step(notInContract(restore)));

            show(TextErrors.Internal, retrieve, world =>
            {
                TextAnswer own = world.Send(TextWorld.Caller, read(world));
                world.Platform.FailWhen = service => true;
                return () => world.Platform.Retrieve(TextWorld.Caller, own.Id);
            });

            Assert.Equal(named, shown);

            // The other direction: what refuses a create refuses nothing else. For every
            // code that leaves at `Create` alone there is a state in which a create ends
            // with it. In that state a change, a delete and a restore end with their own
            // code or with none, and a retrieve with none and with the answer it gave.
            var atCreateAlone = new SortedSet<string>(StringComparer.Ordinal);
            foreach (TestJson error in TestData.Contract["errors"]["guard"].Items)
            {
                List<string> on = error["raisedOn"].Strings();
                if (on.Count == 1 && on[0] == create)
                {
                    atCreateAlone.Add(error["code"].AsString());
                }
            }

            var states = new SortedSet<string>(StringComparer.Ordinal);
            Action<string, Func<TextWorld, StateThatRefusesACreate>> elsewhere = (code, arrange) =>
            {
                Assert.True(states.Add(code), code + " has two states");
                var world = new TextWorld();
                world.FieldState("Fassung", TextWorld.Plain, 5);
                world.Platform.User(TextWorld.Caller).Privileges.Add(FakePlatform.DeletePrivilege);
                TextAnswer own = world.Send(TextWorld.Caller, read(world));
                own.AssertDone();
                DateTime alive = world.Now.AddMinutes(TextLimits.RequestTtlMinutes - 1);
                FakeRow foreign = world.OldRequest(TextWorld.Other, alive);

                StateThatRefusesACreate state = arrange(world);
                RowValues violation = state.Violation ?? new RowValues();
                Guid? by = state.InitiatedBy;

                // A row that carries the violation, as somebody could have stored it
                // while the steps were not active.
                FakeRow planted = null;
                if (state.Violation != null)
                {
                    planted = world.OldRequest(TextWorld.Caller, alive);
                    planted.Values[TextColumns.RecordTable] = TextWorld.Table;
                    planted.Values[TextColumns.RecordId] = TextWorld.RecordId;
                    planted.Values[TextColumns.SourceField] = TextWorld.Field;
                    foreach (string name in violation.Names)
                    {
                        if (name == TextColumns.Owner)
                        {
                            planted.OwnerId = ((RowRef)violation[name]).Id;
                            world.Platform.Share(planted.Id, TextWorld.Caller);
                        }
                        else
                        {
                            planted.Values[name] = violation[name];
                        }
                    }
                }

                TextAnswer before = new TextAnswer(own.Id, world.Platform.Retrieve(TextWorld.Caller, own.Id));
                before.AssertDone();
                Assert.NotNull(before.ResultText);
                Assert.Equal("Fassung", before.Row[TextColumns.Markdown]);
                if (state.Disturb != null)
                {
                    state.Disturb();
                }

                // The state is one in which a create ends with the code.
                RowValues refused = state.Create == null ? read(world) : state.Create();
                foreach (string name in violation.Names)
                {
                    refused[name] = violation[name];
                }

                Assert.Equal(
                    code,
                    Assert.Throws<FakeRequestError>(() => world.Platform.Create(TextWorld.Caller, refused, by)).PluginCode);

                // A change, also one that carries the violation itself.
                RowValues change = state.Violation == null ? new RowValues().Set(TextColumns.Result, "{}") : violation.Copy();
                Assert.Equal(
                    TextErrors.ProtocolWrite,
                    Assert.Throws<FakeRequestError>(() => world.Platform.Update(TextWorld.Caller, own.Id, change.Copy(), by)).PluginCode);
                if (planted != null)
                {
                    Assert.Equal(
                        TextErrors.ProtocolWrite,
                        Assert.Throws<FakeRequestError>(() => world.Platform.Update(TextWorld.Caller, planted.Id, change.Copy(), by)).PluginCode);
                }

                // A delete of somebody else's request that is not expired.
                Assert.Equal(
                    TextErrors.ProtocolDelete,
                    Assert.Throws<FakeRequestError>(() => world.Platform.Delete(TextWorld.Caller, foreign.Id, by)).PluginCode);

                // A retrieve: no code. The creator gets the answer the request gave
                // before; in a call somebody else started, the stored row.
                TextAnswer again = new TextAnswer(
                    own.Id,
                    by.HasValue
                        ? world.Platform.RetrieveInTheNameOf(TextWorld.Caller, by.Value, own.Id)
                        : world.Platform.Retrieve(TextWorld.Caller, own.Id));
                Assert.Equal(RequestStatuses.Done, again.Row.Number(TextColumns.RequestStatus));
                if (by.HasValue)
                {
                    Assert.Null(again.ResultText);
                    Assert.Null(again.Row[TextColumns.Markdown]);
                }
                else
                {
                    Assert.Equal(before.ResultText, again.ResultText);
                    Assert.Equal(before.Row[TextColumns.Markdown], again.Row[TextColumns.Markdown]);
                }

                if (planted != null)
                {
                    Assert.NotNull(world.Platform.Retrieve(TextWorld.Caller, planted.Id));
                    OwnCodeOrNone(TextErrors.ProtocolDelete, () => world.Platform.Delete(TextWorld.Caller, planted.Id, by));
                    Assert.Equal(
                        TextErrors.ProtocolRestore,
                        Assert.Throws<FakeRequestError>(() => world.Platform.Restore(TextWorld.Caller, planted.Id, by)).PluginCode);
                }

                // The own request may be deleted, and nothing is ever restored.
                OwnCodeOrNone(TextErrors.ProtocolDelete, () => world.Platform.Delete(TextWorld.Caller, own.Id, by));
                Assert.Equal(
                    TextErrors.ProtocolRestore,
                    Assert.Throws<FakeRequestError>(() => world.Platform.Restore(TextWorld.Caller, own.Id, by)).PluginCode);
                world.Platform.BeforeCall = null;
            };

            elsewhere(TextErrors.KeyIndexInactive, world => new StateThatRefusesACreate
            {
                // "Active" is remembered for a while; the state begins when that is over.
                Disturb = () =>
                {
                    world.Platform.KeyIndexActive = false;
                    world.Platform.Advance(TimeSpan.FromMinutes(TextLimits.MetadataCacheMinutes).Add(TimeSpan.FromSeconds(1)));
                },
            });
            elsewhere(TextErrors.ProtocolCaller, world => new StateThatRefusesACreate { InitiatedBy = TextWorld.Other });
            elsewhere(TextErrors.ProtocolVersion, world => new StateThatRefusesACreate
            {
                Violation = new RowValues().Set(TextColumns.SchemaVersion, TextRules.SchemaVersion + 1),
            });
            elsewhere(TextErrors.ProtocolKind, world => new StateThatRefusesACreate
            {
                Violation = new RowValues().Set(TextColumns.RequestKind, 9999),
            });
            elsewhere(TextErrors.ProtocolFields, world => new StateThatRefusesACreate
            {
                Violation = new RowValues().Set(TextColumns.Markdown, "x"),
            });
            elsewhere(TextErrors.ProtocolOwner, world => new StateThatRefusesACreate
            {
                Violation = new RowValues().Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Other)),
            });
            elsewhere(TextErrors.LimitRequests, world =>
            {
                for (int index = 0; index < TextLimits.OpenRequestsPerUser; index++)
                {
                    world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
                }

                return new StateThatRefusesACreate();
            });
            elsewhere(TextErrors.ConcurrentUpdate, world =>
            {
                // Another request writes the field state before every service call. It
                // writes what stands there: the row is another one, the version is not.
                world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1, 5);
                Guid state = world.FieldStateRow().Id;
                DateTime saved = world.FieldStateRow().Values.Time(TextColumns.SavedOn).Value;
                return new StateThatRefusesACreate
                {
                    Create = () => world.Commit(5, 1),
                    Disturb = () => world.Platform.BeforeCall = service => world.Platform.AsPlugin(TextWorld.Other, services =>
                    {
                        services.Rows.UpdateLocking(state, new RowValues().Set(TextColumns.SavedOn, saved));
                        return 0;
                    }),
                };
            });

            Assert.Equal(atCreateAlone, states);
        }

        /// <summary>
        /// A state in which a create is refused: by what the call is (who started it), by
        /// what the row says (`Violation`), or by what is the case on the server.
        /// </summary>
        private sealed class StateThatRefusesACreate
        {
            public Func<RowValues> Create;
            public Guid? InitiatedBy;
            public RowValues Violation;
            public Action Disturb;
        }

        private static void OwnCodeOrNone(string ownCode, Action call)
        {
            try
            {
                call();
            }
            catch (FakeRequestError error)
            {
                Assert.Equal(ownCode, error.PluginCode);
            }
        }

        private static FakeRequestError StepRefused(TextWorld world, StepCall call)
        {
            return Assert.Throws<FakeRequestError>(() => world.Platform.Step(call));
        }

        private static RowValues WithoutId(RowValues request)
        {
            request.Remove(TextColumns.PrimaryId);
            return request;
        }

        private static RowValues Upper(RowValues request, string column)
        {
            return request.Set(column, request.Text(column).ToUpperInvariant());
        }

        private static string Entry(string members)
        {
            return "{\"directory\":[{" + members + "}]}";
        }

        private static string Entries(int count)
        {
            var text = new System.Text.StringBuilder("{\"directory\":[");
            for (int index = 0; index < count; index++)
            {
                text.Append(index == 0 ? string.Empty : ",")
                    .Append("{\"name\":\"N").Append(index).Append("\",\"userId\":\"")
                    .Append(TextWorld.Id(TextWorld.Other)).Append("\"}");
            }

            return text.Append("]}").ToString();
        }

        private static int Count(IReadOnlyList<string> calls, string call)
        {
            int count = 0;
            foreach (string made in calls)
            {
                count += made == call ? 1 : 0;
            }

            return count;
        }
    }
}
