using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>`settings.read` and `settings.save` (contract §6.8, §9.2).</summary>
    public sealed class TextSettingsTests
    {
        private static TestJson Read(TextWorld world, Guid user)
        {
            TextAnswer answer = world.Send(user, world.ColumnRequest(RequestKinds.SettingsRead));
            answer.AssertDone();
            return answer.Result;
        }

        private static List<string> Fields(TestJson value)
        {
            var names = new List<string>();
            foreach (KeyValuePair<string, TestJson> member in value.Members)
            {
                names.Add(member.Key);
            }

            return names;
        }

        /// <summary>The value the contract gives a setting when nobody set it.</summary>
        private static TestJson DefaultOf(string path)
        {
            foreach (TestJson setting in TestData.InstalledContract["settings"].Items)
            {
                if (setting["path"].AsString() == path)
                {
                    return setting["default"];
                }
            }

            throw new InvalidOperationException("the contract has no setting " + path);
        }

        private static TestJson At(TestJson value, string path)
        {
            foreach (string part in path.Split('.'))
            {
                value = value[part];
                Assert.NotNull(value);
            }

            return value;
        }

        [Fact]
        public void the_queue_that_sends_is_required_only_when_e_mails_would_go_out()
        {
            foreach (bool column in new[] { false, true })
            {
                foreach (bool mentions in new[] { false, true })
                {
                    foreach (bool email in new[] { false, true })
                    {
                        // Each named, whatever the default is, over a row of 2.0 that has the e-mail on.
                        Func<string, string> data = queue => "{\"enabled\":" + (column ? "true" : "false")
                            + ",\"mentions\":{\"enabled\":" + (mentions ? "true" : "false")
                            + ",\"email\":{\"enabled\":" + (email ? "true" : "false") + queue + "}}}";
                        var world = new TextWorld(enabled: false);
                        world.Settings("{\"enabled\":true,\"mentions\":{\"enabled\":true,\"email\":{\"enabled\":true}}}");
                        TextAnswer answer = world.Send(TextWorld.Admin, world.SaveSettings(data(string.Empty)));
                        if (column && mentions && email)
                        {
                            answer.AssertRejected(TextErrors.SettingsInvalid);
                        }
                        else
                        {
                            answer.AssertDone();
                        }

                        world.Send(TextWorld.Admin, world.SaveSettings(
                            data(",\"senderQueueId\":\"55555555-5555-4555-8555-555555555555\""))).AssertDone();
                    }
                }
            }
        }

        [Fact]
        public void without_a_settings_row_the_column_is_off_and_the_defaults_are_delivered()
        {
            var world = new TextWorld(enabled: false);
            TestJson norow = TestData.InstalledContract["requestKinds"].Items[0]["withoutSettingsRow"];
            Assert.Equal("defaults", norow["values"].AsString());

            TestJson user = Read(world, TextWorld.Caller);
            Assert.Equal(TextContractTests.Flag(norow["enabled"]), user["enabled"].AsBool());
            Assert.Equal(TextContractTests.Number(norow["version"]), user["version"].AsInt());
            Assert.False(user["enabled"].AsBool());
            Assert.Equal(0, user["version"].AsInt());
            Assert.False(user["admin"].AsBool());
            Assert.False(user.Has("settings"));
            Assert.Empty(user["templates"].Items);
            Assert.Empty(user["images"]["allowedHosts"].Items);
            foreach (string path in new[] { "mentions.enabled", "mentions.graceSeconds", "mentions.maxRecipientsPerField", "images.enabled", "images.maxBytes", "images.maxPerField" })
            {
                Assert.True(TestJson.SameContent(DefaultOf(path), At(user, path)), path);
            }

            // Without `E` the metadata are not asked, and nothing is written.
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.False(call.StartsWith("metadata.query", StringComparison.Ordinal), call);
                Assert.False(call.StartsWith("hosts.", StringComparison.Ordinal), call);
            }

            // The administration gets every setting with its default.
            TestJson admin = Read(world, TextWorld.Admin);
            Assert.True(admin["admin"].AsBool());
            int compared = 0;
            foreach (TestJson setting in TestData.InstalledContract["settings"].Items)
            {
                string path = setting["path"].AsString();
                if (path == "templates")
                {
                    // The templates stand in the result once, for everybody.
                    Assert.False(admin["settings"].Has("templates"));
                    continue;
                }

                Assert.True(TestJson.SameContent(setting["default"], At(admin["settings"], path)), path);
                compared++;
            }

            Assert.Equal(TestData.InstalledContract["settings"].Items.Count - 1, compared);
        }

        [Fact]
        public void the_result_has_the_fields_of_its_case_and_no_others()
        {
            var world = new TextWorld();
            foreach (TestJson resultCase in TestData.InstalledContract["requestKinds"].Items[0]["resultCases"].Items)
            {
                bool admin = resultCase["when"]["admin"].AsBool();
                TestJson result = Read(world, admin ? TextWorld.Admin : TextWorld.Caller);
                Assert.Equal(resultCase["fields"].Strings(), Fields(result));
                Assert.Equal(admin, result["admin"].AsBool());

                // The parts of the result and where their values come from (`resultParts`).
                TestJson parts = TestData.InstalledContract["requestKinds"].Items[0]["resultParts"];
                Assert.Equal(
                    new[] { "mentions", "images", "templates", "limits", "cleanup", "settings", "markdown" },
                    Fields(parts));
                Assert.Equal(parts["markdown"].Strings(), Fields(result["markdown"]));
                Assert.Equal(parts["mentions"].Strings(), Fields(result["mentions"]));
                Assert.Equal(parts["images"].Strings(), Fields(result["images"]));
                Assert.Equal("stored", parts["templates"].AsString());
                Assert.Equal(TestJsonKind.Array, result["templates"].Kind);

                Assert.Equal("cleanup.reported", parts["cleanup"].AsString());
                TestJson reported = TestData.Contract["cleanup"]["reported"];
                var cleanup = new List<string>(reported["all"].Strings());
                if (admin)
                {
                    cleanup.AddRange(reported["admin"].Strings());
                }

                Assert.Equal(cleanup, Fields(result["cleanup"]));
                Assert.Equal(new[] { "lastRunOn", "due" }, reported["all"].Strings());
                Assert.Equal(new[] { "overdue" }, reported["admin"].Strings());

                // Each limit with its value from §9.1.
                Assert.Equal(parts["limits"].Strings(), Fields(result["limits"]));
                Assert.Equal(
                    new[] { "markdownMaxLength", "draftDataMaxLength", "directoryMaxEntries", "imageMaxBytes" },
                    parts["limits"].Strings());
                foreach (string limit in parts["limits"].Strings())
                {
                    int inContract = -1;
                    foreach (TestJson named in TestData.Contract["limits"].Items)
                    {
                        if (named["name"].AsString() == limit)
                        {
                            inContract = TextContractTests.Number(named["value"]);
                        }
                    }

                    Assert.True(inContract >= 0, limit + " is no limit of the contract");
                    Assert.Equal(inContract, result["limits"][limit].AsInt());
                }

                Assert.Equal(TextLimits.MarkdownMaxLength, result["limits"]["markdownMaxLength"].AsInt());
                Assert.Equal(TextLimits.DraftDataMaxLength, result["limits"]["draftDataMaxLength"].AsInt());
                Assert.Equal(TextLimits.DirectoryMaxEntries, result["limits"]["directoryMaxEntries"].AsInt());
                Assert.Equal(TextLimits.ImageMaxBytes, result["limits"]["imageMaxBytes"].AsInt());

                // The stored settings go to the administration alone, and without the templates.
                Assert.Equal("storedWithoutTemplates", parts["settings"].AsString());
                Assert.Equal(admin, result.Has("settings"));
                if (admin)
                {
                    Assert.False(result["settings"].Has("templates"));
                }
            }
        }

        [Fact]
        public void enabled_means_a_settings_row_that_says_so_and_a_column_that_is_supported()
        {
            var world = new TextWorld();
            Assert.True(Read(world, TextWorld.Caller)["enabled"].AsBool());

            // The settings say yes, the column is protected meanwhile.
            var secured = new TextWorld();
            secured.Account.Columns[TextWorld.Field].Secured = true;
            TestJson result = Read(secured, TextWorld.Caller);
            Assert.False(result["enabled"].AsBool());
            Assert.Equal(1, result["version"].AsInt());

            // The table is gone.
            var gone = new TextWorld();
            gone.Platform.RemoveTable(TextWorld.Table);
            Assert.False(Read(gone, TextWorld.Caller)["enabled"].AsBool());

            // The settings say no.
            var off = new TextWorld(enabled: false);
            off.Settings("{\"enabled\":false}", 4);
            result = Read(off, TextWorld.Caller);
            Assert.False(result["enabled"].AsBool());
            Assert.Equal(4, result["version"].AsInt());

            // settings.read needs no right at the host table and names no record.
            var stranger = new TextWorld();
            Assert.True(Read(stranger, TextWorld.Stranger)["enabled"].AsBool());
        }

        [Fact]
        public void saving_creates_the_row_complete_and_counts_its_version()
        {
            var world = new TextWorld(enabled: false);
            string key = TextKeys.Settings(TextWorld.Table, TextWorld.Field);

            TextAnswer first = world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":9}}"));
            first.AssertDone();
            Assert.Equal(1, first.Result["version"].AsInt());
            Assert.Equal(new[] { "version" }, Fields(first.Result));

            FakeRow row = world.Platform.RowByKey(key);
            Assert.Equal(FakePlatform.SystemUserId, row.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, row.CreatedBy);
            Assert.Equal(RowKinds.Settings, row.Kind);
            Assert.Equal(key, row.Values.Text(TextColumns.Name));
            Assert.Equal(TextRules.SchemaVersion, row.Values.Number(TextColumns.SchemaVersion));
            Assert.Equal(TextWorld.Table, row.Values.Text(TextColumns.RecordTable));
            Assert.Equal(TextWorld.Field, row.Values.Text(TextColumns.SourceField));
            Assert.Equal(1, row.Values.Number(TextColumns.Version));
            Assert.Equal(TextWorld.Id(TextWorld.Admin), row.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(world.Now, row.Values.Time(TextColumns.SavedOn));
            Assert.False(row.Values.Has(TextColumns.ExpiresOn));

            // What is stored is complete: every setting of the contract with its value.
            TestJson stored = TestJson.Parse(row.Values.Text(TextColumns.Data));
            foreach (TestJson setting in TestData.InstalledContract["settings"].Items)
            {
                string path = setting["path"].AsString();
                TestJson expected = setting["default"];
                if (path == "enabled")
                {
                    Assert.True(At(stored, path).AsBool());
                }
                else if (path == "mentions.graceSeconds")
                {
                    Assert.Equal(9, At(stored, path).AsInt());
                }
                else if (expected.IsNull)
                {
                    Assert.Empty(At(stored, path).Items);
                }
                else
                {
                    Assert.True(TestJson.SameContent(expected, At(stored, path)), path);
                }
            }

            // The content of the request does not stay in the request row.
            Assert.False(world.Platform.Row(first.Id).Values.Has(TextColumns.Data));

            // Every user reads the new state at once.
            TestJson read = Read(world, TextWorld.Caller);
            Assert.True(read["enabled"].AsBool());
            Assert.Equal(9, read["mentions"]["graceSeconds"].AsInt());

            // Saving again changes the same row. What the request leaves out goes back to its default.
            world.Platform.Advance(TimeSpan.FromMinutes(1));
            TextAnswer second = world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}", 1));
            second.AssertDone();
            Assert.Equal(2, second.Result["version"].AsInt());
            FakeRow changed = world.Platform.RowByKey(key);
            Assert.Equal(row.Id, changed.Id);
            Assert.Equal(world.Now, changed.Values.Time(TextColumns.SavedOn));
            Assert.Equal(5, At(TestJson.Parse(changed.Values.Text(TextColumns.Data)), "mentions.graceSeconds").AsInt());
        }

        [Fact]
        public void the_expected_version_protects_against_a_second_administrator()
        {
            var world = new TextWorld();
            string before = world.ServiceRows();

            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":false}", 2)).AssertRejected(TextErrors.VersionConflict);
            Assert.Equal(
                TextErrors.ProtocolFields,
                world.Refused(TextWorld.Admin, world.SaveSettings("{\"enabled\":false}", 0)).PluginCode);
            Assert.Equal(before, world.ServiceRows());

            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":false}", 1)).AssertDone();
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}", 1)).AssertRejected(TextErrors.VersionConflict);

            // Without a version the request means whatever is there.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}")).AssertDone();
            Assert.Equal(3, Read(world, TextWorld.Admin)["version"].AsInt());

            // Without a row the counter is 0: a request that expects a version is too late.
            var empty = new TextWorld(enabled: false);
            empty.Send(TextWorld.Admin, empty.SaveSettings("{\"enabled\":true}", 1)).AssertRejected(TextErrors.VersionConflict);
            Assert.Null(empty.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)));
        }

        [Fact]
        public void a_column_that_lost_its_support_can_be_switched_off_but_not_on()
        {
            var world = new TextWorld();
            world.Account.Columns[TextWorld.Field].Secured = true;
            string before = world.ServiceRows();

            // Switching on, also on again, is refused, and the support is asked without the cache.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}")).AssertRejected(TextErrors.ColumnNotSupported);
            Assert.Contains("metadata.query account|description", world.Platform.AllCalls);
            Assert.Equal(before, world.ServiceRows());

            // Switching off works, and the metadata are not asked for it.
            int asked = world.Platform.AllCalls.Count;
            TextAnswer off = world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":false}"));
            off.AssertDone();
            Assert.Equal(2, off.Result["version"].AsInt());
            for (int index = asked; index < world.Platform.AllCalls.Count; index++)
            {
                Assert.False(world.Platform.AllCalls[index].StartsWith("metadata.query", StringComparison.Ordinal));
            }

            // Leaving `enabled` out is switching off as well.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"mentions\":{\"graceSeconds\":3}}")).AssertDone();
            Assert.False(Read(world, TextWorld.Admin)["settings"]["enabled"].AsBool());

            // The same for a table that is gone, and for a column that never was one.
            var gone = new TextWorld();
            gone.Platform.RemoveTable(TextWorld.Table);
            gone.Send(TextWorld.Admin, gone.SaveSettings("{\"enabled\":true}")).AssertRejected(TextErrors.ColumnNotSupported);
            gone.Send(TextWorld.Admin, gone.SaveSettings("{\"enabled\":false}")).AssertDone();

            var other = new TextWorld(enabled: false);
            RowValues request = other.SaveSettings("{\"enabled\":true}").Set(TextColumns.SourceField, "gibtesnicht");
            other.Send(TextWorld.Admin, request).AssertRejected(TextErrors.ColumnNotSupported);
        }

        public static IEnumerable<object[]> UnsupportedColumns()
        {
            yield return new object[] { "secured" };
            yield return new object[] { "richText" };
            yield return new object[] { "otherType" };
            yield return new object[] { "noAuditColumns" };
            yield return new object[] { "virtualTable" };
            yield return new object[] { "elasticTable" };
        }

        [Theory]
        [MemberData(nameof(UnsupportedColumns))]
        public void what_the_tool_cannot_carry_is_not_supported(string reason)
        {
            var world = new TextWorld(enabled: false);
            FakeHostColumn column = world.Account.Columns[TextWorld.Field];
            switch (reason)
            {
                case "secured":
                    column.Secured = true;
                    break;
                case "richText":
                    column.RichText = true;
                    break;
                case "otherType":
                    column.Kind = HostColumnKind.Other;
                    break;
                case "noAuditColumns":
                    world.Account.HasAuditColumns = false;
                    break;
                case "virtualTable":
                    world.Account.Kind = HostTableKind.Virtual;
                    break;
                default:
                    world.Account.Kind = HostTableKind.Elastic;
                    break;
            }

            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}")).AssertRejected(TextErrors.ColumnNotSupported);
            Assert.Null(world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)));
        }

        public static IEnumerable<object[]> InvalidSettings()
        {
            string id = "\"id\":\"99999999-9999-4999-8999-999999999999\"";
            yield return new object[] { "unknown member", "{\"enabled\":true,\"farbe\":\"rot\"}" };
            yield return new object[] { "unknown member in a group", "{\"mentions\":{\"laut\":true}}" };
            yield return new object[] { "wrong type of a flag", "{\"enabled\":\"true\"}" };
            yield return new object[] { "wrong type of a number", "{\"mentions\":{\"graceSeconds\":\"5\"}}" };
            yield return new object[] { "a fraction", "{\"mentions\":{\"graceSeconds\":5.5}}" };
            yield return new object[] { "below the minimum", "{\"mentions\":{\"inApp\":{\"expiryDays\":0}}}" };
            yield return new object[] { "above the maximum", "{\"mentions\":{\"graceSeconds\":61}}" };
            yield return new object[] { "image size above the limit", "{\"images\":{\"maxBytes\":737281}}" };
            yield return new object[] { "a text too long", "{\"mentions\":{\"inApp\":{\"title\":\"" + new string('t', 201) + "\"}}}" };
            yield return new object[] { "a group that is no object", "{\"mentions\":true}" };
            yield return new object[] { "a path as a name", "{\"enabled\":true,\"mentions.graceSeconds\":30}" };
            yield return new object[] { "a path as a name in a group", "{\"mentions\":{\"inApp.expiryDays\":14}}" };
            yield return new object[] { "a name with a dot that is no path", "{\"mentions\":{\"grace.seconds\":30}}" };
            yield return new object[] { "a name used twice", "{\"enabled\":true,\"enabled\":false}" };
            yield return new object[] { "a name used twice in a group", "{\"mentions\":{\"graceSeconds\":5,\"graceSeconds\":6}}" };
            yield return new object[] { "nested deeper than anything in the settings", "{\"templates\":" + new string('[', 20) + new string(']', 20) + "}" };
            yield return new object[] { "host with a scheme", "{\"images\":{\"allowedHosts\":[\"https://example.com\"]}}" };
            yield return new object[] { "host in capitals", "{\"images\":{\"allowedHosts\":[\"Example.com\"]}}" };
            yield return new object[] { "host with a port", "{\"images\":{\"allowedHosts\":[\"example.com:8080\"]}}" };
            yield return new object[] { "host with a path", "{\"images\":{\"allowedHosts\":[\"example.com/bilder\"]}}" };
            yield return new object[] { "empty host", "{\"images\":{\"allowedHosts\":[\"\"]}}" };
            yield return new object[] { "host too long", "{\"images\":{\"allowedHosts\":[\"" + new string('a', 254) + "\"]}}" };
            yield return new object[] { "hosts no list", "{\"images\":{\"allowedHosts\":\"example.com\"}}" };
            yield return new object[] { "template without a name", "{\"templates\":[{" + id + ",\"name\":\"\",\"markdown\":\"x\"}]}" };
            yield return new object[] { "template with a long name", "{\"templates\":[{" + id + ",\"name\":\"" + new string('n', 101) + "\",\"markdown\":\"x\"}]}" };
            yield return new object[] { "template without an id", "{\"templates\":[{\"name\":\"A\",\"markdown\":\"x\"}]}" };
            yield return new object[] { "template with no id", "{\"templates\":[{\"id\":\"eins\",\"name\":\"A\",\"markdown\":\"x\"}]}" };
            yield return new object[] { "template with a fourth member", "{\"templates\":[{" + id + ",\"name\":\"A\",\"markdown\":\"x\",\"farbe\":1}]}" };
            yield return new object[] { "template above the length limit", "{\"templates\":[{" + id + ",\"name\":\"A\",\"markdown\":\"" + new string('m', 10001) + "\"}]}" };
        }

        [Theory]
        [MemberData(nameof(InvalidSettings))]
        public void settings_that_do_not_follow_the_contract_are_refused_whole(string name, string data)
        {
            var world = new TextWorld();
            string before = world.ServiceRows();
            TextAnswer answer = world.Send(TextWorld.Admin, world.SaveSettings(data));
            Assert.True(answer.Rejected, name + " was accepted");
            answer.AssertRejected(TextErrors.SettingsInvalid);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void what_is_no_json_object_never_becomes_a_row_and_what_is_one_is_rejected_as_settings()
        {
            // §6.4: no JSON object is a violation of the protocol, a JSON object that does
            // not conform is `SETTINGS_INVALID`. The line between the two is the grammar,
            // not what the reader of the plug-in happens to follow.
            var world = new TextWorld();
            foreach (string data in new[] { "{garbage", "{\"enabled\":true", "{\"enabled\":true}}", "{\"enabled\":true,}", "[{}]", "null" })
            {
                string before = world.Platform.Fingerprint();
                FakeRequestError error = world.Refused(TextWorld.Admin, world.SaveSettings(data));
                Assert.Equal(TextErrors.ProtocolFields, error.PluginCode);
                Assert.Equal(TextProtocolException.Describe(TextErrors.ProtocolFields) + " (" + TextColumns.Data + ")", error.PluginDetail);
                Assert.Equal(before, world.Platform.Fingerprint());
            }

            string settings = world.ServiceRows();
            foreach (string data in new[]
            {
                "{\"enabled\":true,\"enabled\":false}",
                "{\"templates\":" + new string('[', 20) + new string(']', 20) + "}",
            })
            {
                TextAnswer answer = world.Send(TextWorld.Admin, world.SaveSettings(data));
                answer.AssertRejected(TextErrors.SettingsInvalid);
                Assert.Null(answer.ResultText);
                Assert.Equal(settings, world.ServiceRows());
            }

            // Who may not save settings learns that first, whatever the object is like.
            world.Send(TextWorld.Caller, world.SaveSettings("{\"enabled\":true,\"enabled\":false}")).AssertRejected(TextErrors.AdminRequired);

            // The directory of a draft has no such line: the guard reads it, and a value it
            // cannot read is a violation.
            FakeRequestError draft = world.Refused(
                TextWorld.Caller,
                world.SaveDraft("a", TextWorld.Plain).Set(TextColumns.Data, "{\"directory\":[],\"directory\":[]}"));
            Assert.Equal(TextErrors.ProtocolFields, draft.PluginCode);
        }

        [Fact]
        public void the_largest_values_the_contract_allows_are_accepted()
        {
            var world = new TextWorld();
            string id = "99999999-9999-4999-8999-999999999999";
            string data = "{\"enabled\":true,\"mentions\":{\"graceSeconds\":60,\"inApp\":{\"expiryDays\":90,\"title\":\"" + new string('t', 200)
                + "\"}},\"images\":{\"maxBytes\":737280,\"allowedHosts\":[\"bilder.example.com\",\"" + new string('a', 253)
                + "\"]},\"templates\":[{\"id\":\"" + id + "\",\"name\":\"" + new string('n', 100) + "\",\"markdown\":\"Erste Zeile\\r\\nZweite\"}]}";
            world.Send(TextWorld.Admin, world.SaveSettings(data)).AssertDone();

            TestJson read = Read(world, TextWorld.Caller);
            Assert.Equal(2, read["images"]["allowedHosts"].Items.Count);
            Assert.Equal("bilder.example.com", read["images"]["allowedHosts"].Items[0].AsString());
            Assert.Single(read["templates"].Items);
            Assert.Equal(id, read["templates"].Items[0]["id"].AsString());
            Assert.Equal(60, read["mentions"]["graceSeconds"].AsInt());

            // More than the settings may hold altogether is refused: every template is as
            // long as it may be, and what is stored writes each of its line ends in two characters.
            var templates = new System.Text.StringBuilder("{\"templates\":[");
            var lines = new System.Text.StringBuilder();
            for (int index = 0; index < TextLimits.MarkdownMaxLength; index++)
            {
                lines.Append("\\n");
            }

            for (int index = 0; index < 50; index++)
            {
                templates.Append(index == 0 ? string.Empty : ",")
                    .Append("{\"id\":\"99999999-9999-4999-8999-0000000000").Append(index.ToString("00", System.Globalization.CultureInfo.InvariantCulture))
                    .Append("\",\"name\":\"V\",\"markdown\":\"").Append(lines).Append("\"}");
            }

            templates.Append("]}");
            Assert.True(templates.Length > TextLimits.SettingsMaxLength);
            Assert.True(templates.Length <= Contract.Column(TextColumns.Data).MaxLength.Value);
            string before = world.ServiceRows();
            world.Send(TextWorld.Admin, world.SaveSettings(templates.ToString())).AssertRejected(TextErrors.SettingsInvalid);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void fifty_hosts_and_fifty_templates_are_the_most()
        {
            Assert.Equal(50, TextLimits.AllowedHostsMaxEntries);
            Assert.Equal(50, TextLimits.TemplatesMaxEntries);
            Func<int, string> hosts = count =>
            {
                var text = new System.Text.StringBuilder("{\"images\":{\"allowedHosts\":[");
                for (int index = 0; index < count; index++)
                {
                    text.Append(index == 0 ? string.Empty : ",").Append("\"h").Append(index).Append(".example.com\"");
                }

                return text.Append("]}}").ToString();
            };
            Func<int, string> templates = count =>
            {
                var text = new System.Text.StringBuilder("{\"templates\":[");
                for (int index = 0; index < count; index++)
                {
                    text.Append(index == 0 ? string.Empty : ",")
                        .Append("{\"id\":\"99999999-9999-4999-8999-")
                        .Append(index.ToString("x12", System.Globalization.CultureInfo.InvariantCulture))
                        .Append("\",\"name\":\"Vorlage ").Append(index).Append("\",\"markdown\":\"x\"}");
                }

                return text.Append("]}").ToString();
            };

            var world = new TextWorld();
            world.Send(TextWorld.Admin, world.SaveSettings(hosts(TextLimits.AllowedHostsMaxEntries))).AssertDone();
            Assert.Equal(50, Read(world, TextWorld.Admin)["settings"]["images"]["allowedHosts"].Items.Count);
            string before = world.ServiceRows();
            world.Send(TextWorld.Admin, world.SaveSettings(hosts(TextLimits.AllowedHostsMaxEntries + 1))).AssertRejected(TextErrors.SettingsInvalid);
            Assert.Equal(before, world.ServiceRows());

            world.Send(TextWorld.Admin, world.SaveSettings(templates(TextLimits.TemplatesMaxEntries))).AssertDone();
            Assert.Equal(50, Read(world, TextWorld.Admin)["templates"].Items.Count);
            before = world.ServiceRows();
            world.Send(TextWorld.Admin, world.SaveSettings(templates(TextLimits.TemplatesMaxEntries + 1))).AssertRejected(TextErrors.SettingsInvalid);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void only_the_administration_saves_settings()
        {
            var world = new TextWorld();
            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.SaveSettings("{\"enabled\":false}")).AssertRejected(TextErrors.AdminRequired);

            // Before anything else: also with settings nobody could save.
            world.Send(TextWorld.Caller, world.SaveSettings("{\"farbe\":1}", 9)).AssertRejected(TextErrors.AdminRequired);
            Assert.Equal(before, world.ServiceRows());
            Assert.Equal(FakePlatform.WritePrivilege, "prvWrite" + TestData.Contract["table"]["schemaName"].AsString());
        }

        [Fact]
        public void a_settings_row_nobody_can_read_counts_as_the_defaults()
        {
            var world = new TextWorld(enabled: false);
            world.Settings("kein JSON", 3);
            TestJson result = Read(world, TextWorld.Admin);
            Assert.False(result["enabled"].AsBool());
            Assert.Equal(3, result["version"].AsInt());
            Assert.Equal(5, result["mentions"]["graceSeconds"].AsInt());
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.ColumnNotEnabled);

            // Saving puts it right and counts on.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}", 3)).AssertDone();
            Assert.Equal(4, Read(world, TextWorld.Admin)["version"].AsInt());
        }
    }
}
