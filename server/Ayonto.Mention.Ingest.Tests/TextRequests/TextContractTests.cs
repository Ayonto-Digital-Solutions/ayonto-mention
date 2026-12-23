using System;
using System.Collections.Generic;
using System.Globalization;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The plug-in reads no file at run time: every name, number, code and order of the
    /// contract is a constant in its code. These tests read
    /// `powerplatform/contract/ayonto_text.contract.json` and fail on each single value
    /// that differs, in either direction: a constant the file does not have is as wrong
    /// as a value of the file the code does not know.
    ///
    /// Values are compared, not their spelling: a yes/no the file writes as the text
    /// "false" and a number it writes as the text "0" are the same value.
    /// </summary>
    public sealed class TextContractTests
    {
        private static readonly TestJson File = TestData.Contract;

        [Fact]
        public void table_key_and_plugin_are_named_as_in_the_contract()
        {
            Assert.Equal("ayonto_text", File["contract"].AsString());
            Assert.Equal(TextRules.SchemaVersion, Number(File["schemaVersion"]));
            Assert.Equal(TextColumns.Table, File["table"]["logicalName"].AsString());
            Assert.Equal(TextColumns.TableSchemaName, File["table"]["schemaName"].AsString());
            Assert.Equal(TextColumns.PrimaryId, File["table"]["primaryIdAttribute"].AsString());
            Assert.Single(File["keys"].Items);
            Assert.Equal(TextColumns.AlternateKey, File["keys"].Items[0]["logicalName"].AsString());
            Assert.Equal(new[] { TextColumns.Key }, File["keys"].Items[0]["columns"].Strings());
            Assert.Equal(TextColumns.KeyAlphabet, File["keyAlphabet"].AsString());
            Assert.Equal(TextRules.PluginAssembly, File["plugin"]["assembly"].AsString());
            Assert.Equal(TextRules.PluginType, File["plugin"]["type"].AsString());
            Assert.Equal(TextRules.OwnWriteVariable, File["ownWrites"]["sharedVariable"].AsString());
            Assert.Equal("SYSTEM", File["ownWrites"]["user"].AsString());
            Assert.Equal(TextRules.RulesVersion, Number(File["plainText"]["rulesVersion"]));
            Assert.Equal(TextColumns.Owner, File["requestRow"]["ownerColumn"].AsString());
        }

        /// <summary>
        /// Which steps mark the plug-in's own writes is no constant of the code, it is what
        /// they do. So every step is run with a call it lets through, and the marks are
        /// counted. The restore block lets nothing through, and refuses before it could mark.
        /// </summary>
        [Fact]
        public void the_steps_that_mark_the_own_writes_are_those_of_the_contract()
        {
            var marking = new List<string>();
            foreach (StepSpec step in StepSpecs.All)
            {
                var world = new TextWorld();
                FakeRow row = world.Settings("{\"enabled\":true}");
                TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
                bool changesARow = step.Name == StepSpecs.WriteProtection || step.Name == StepSpecs.DeleteProtection;

                StepCall call = FakePlatform.Call(step.Message, step.Stage, changesARow ? FakePlatform.SystemUserId : TextWorld.Caller);
                if (step.Name == StepSpecs.Result)
                {
                    call.Delivered = new RowValues();
                    call.DeliveredId = answer.Id;
                }
                else if (step.Message == "Create")
                {
                    call.Target = world.SaveDraft(TextWorld.Markdown, TextWorld.Plain);
                }
                else
                {
                    call.TargetId = row.Id;
                    call.Target = new RowValues().Set(TextColumns.Data, "{}");
                    call.Ancestors = new[] { new AncestorStep(TextColumns.Table, true) };
                }

                bool refused = false;
                int marks = 0;
                call.MarkOwnWrites = () => marks++;
                world.Platform.AsPlugin(TextWorld.Caller, services =>
                {
                    try
                    {
                        Assert.Null(TextRequestSteps.Run(call, services, world.Now).Code);
                    }
                    catch (TextProtocolException)
                    {
                        refused = true;
                    }

                    return true;
                });

                Assert.True(refused == (step.Name == StepSpecs.RestoreBlock), step.Name + (refused ? " refused the call" : " let the call through"));
                if (marks > 0)
                {
                    marking.Add(step.Name);
                }
            }

            Assert.Equal(File["ownWrites"]["markedIn"].Strings(), marking);
        }

        [Fact]
        public void every_column_has_the_name_type_and_range_of_the_contract()
        {
            IReadOnlyList<TestJson> columns = File["columns"].Items;
            Assert.Equal(columns.Count, TextColumns.All.Count);
            var types = new Dictionary<string, ColumnType>(StringComparer.Ordinal)
            {
                { "primarykey", ColumnType.PrimaryKey },
                { "nvarchar", ColumnType.Text },
                { "ntext", ColumnType.Memo },
                { "int", ColumnType.Integer },
                { "bit", ColumnType.Boolean },
                { "picklist", ColumnType.Choice },
                { "datetime", ColumnType.DateTime },
            };

            for (int index = 0; index < columns.Count; index++)
            {
                TestJson column = columns[index];
                ColumnSpec spec = TextColumns.All[index];
                string name = column["logicalName"].AsString();
                Assert.Equal(name, spec.LogicalName);
                Assert.Equal(name, column["schemaName"].AsString().ToLowerInvariant());
                Assert.Same(spec, Contract.Column(name));
                Assert.True(types.ContainsKey(column["type"].AsString()), name + " has a type the code does not know");
                Assert.Equal(types[column["type"].AsString()], spec.Type);
                Assert.Equal(Flag(column["required"]), spec.Required);
                Assert.Equal(OptionalNumber(column["maxLength"]), spec.MaxLength);
                Assert.Equal(OptionalNumber(column["minValue"]), spec.MinValue);
                Assert.Equal(OptionalNumber(column["maxValue"]), spec.MaxValue);
                Assert.Equal(column["choice"] == null ? null : column["choice"].AsString(), spec.Choice);

                // The constant that names the column is the one the list was built from.
                Assert.Equal(name, ConstantOf(typeof(TextColumns), column["schemaName"].AsString().Substring("ayonto_".Length)));
            }

            Assert.Null(Contract.Column("ownerid"));
            Assert.Null(Contract.Column("ayonto_nosuchcolumn"));
        }

        [Fact]
        public void every_choice_value_is_the_one_of_the_contract()
        {
            AssertChoice("ayonto_kind", RowKinds.Choice, RowKinds.All, typeof(RowKinds));
            AssertChoice("ayonto_requestkind", RequestKinds.Choice, RequestKinds.All, typeof(RequestKinds));
            AssertChoice("ayonto_requeststatus", RequestStatuses.Choice, RequestStatuses.All, typeof(RequestStatuses));

            int prefix = Number(File["publisher"]["optionValuePrefix"]);
            foreach (KeyValuePair<string, int> kind in RowKinds.All)
            {
                Assert.Equal(prefix, kind.Value / 10000);
            }
        }

        [Fact]
        public void every_limit_has_the_value_of_the_contract()
        {
            IReadOnlyList<TestJson> limits = File["limits"].Items;
            Assert.Equal(limits.Count, TextLimits.All.Count);
            for (int index = 0; index < limits.Count; index++)
            {
                string name = limits[index]["name"].AsString();
                Assert.Equal(name, TextLimits.All[index].Key);
                Assert.True(
                    Number(limits[index]["value"]) == TextLimits.All[index].Value,
                    name + ": the contract says " + limits[index]["value"].Text + ", the code " + TextLimits.All[index].Value);
                Assert.Equal(
                    TextLimits.All[index].Value.ToString(CultureInfo.InvariantCulture),
                    ConstantOf(typeof(TextLimits), char.ToUpperInvariant(name[0]) + name.Substring(1)));
            }

            Assert.Equal("markdownMaxLength", File["plainText"]["maxLength"].AsString());
            Assert.Equal("adoptionGraceSeconds", File["adoption"]["grace"].AsString());
            Assert.Equal("openRequestsPerUser", File["requestRow"]["limit"]["name"].AsString());
            Assert.Equal(TextErrors.LimitRequests, File["requestRow"]["limit"]["code"].AsString());
            Assert.Equal(new[] { StepSpecs.Guard, StepSpecs.Processing }, File["requestRow"]["limit"]["countedIn"].Strings());
        }

        [Fact]
        public void every_code_has_the_sentence_and_the_place_of_the_contract()
        {
            TestJson errors = File["errors"];
            Assert.Equal(TextErrors.ExceptionFormat, errors["exceptionFormat"].AsString());
            Assert.Equal(TextErrors.CodePattern, errors["codePattern"].AsString());
            AssertErrors(errors["guard"], TextErrors.Guard);
            AssertErrors(errors["rejection"], TextErrors.Rejection);
            Assert.Equal(errors["guardOrder"].Strings(), TextErrors.GuardOrder);

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (ErrorSpec error in TextErrors.Guard)
            {
                Assert.True(seen.Add(error.Code), error.Code + " is named twice");
            }

            foreach (ErrorSpec error in TextErrors.Rejection)
            {
                Assert.True(seen.Add(error.Code), error.Code + " is named twice");
            }

            // What a client reads off an exception is the form of the contract.
            var refused = new TextProtocolException(TextErrors.ProtocolWrite);
            Assert.Equal(
                errors["exceptionFormat"].AsString()
                    .Replace("{code}", TextErrors.ProtocolWrite)
                    .Replace("{detail}", TextProtocolException.Describe(TextErrors.ProtocolWrite)),
                refused.Message);
        }

        [Fact]
        public void every_request_kind_is_described_as_in_the_contract()
        {
            IReadOnlyList<TestJson> kinds = File["requestKinds"].Items;
            Assert.Equal(kinds.Count, RequestKindSpecs.All.Count);
            for (int index = 0; index < kinds.Count; index++)
            {
                TestJson kind = kinds[index];
                RequestKindSpec spec = RequestKindSpecs.All[index];
                string name = kind["name"].AsString();
                Assert.Equal(name, spec.Name);
                Assert.Equal(Number(kind["value"]), spec.Value);
                Assert.Same(spec, Contract.RequestKind(spec.Value));
                Assert.Equal(kind["availableFrom"].AsString(), spec.AvailableFrom);
                Assert.Equal(kind["delivery"].AsString(), spec.Delivery);
                Assert.Equal(Flag(kind["admin"]), spec.Admin);
                Assert.Equal(kind["delivery"].AsString() == "computed", spec.IsComputed);
                Assert.Equal(kind["availableFrom"].AsString() == "M1", spec.IsAvailable);

                Assert.Equal(kind["input"].Items.Count, spec.Inputs.Count);
                for (int input = 0; input < spec.Inputs.Count; input++)
                {
                    Assert.Equal(kind["input"].Items[input]["column"].AsString(), spec.Inputs[input].Column);
                    Assert.Equal(kind["input"].Items[input]["need"].AsString(), spec.Inputs[input].Need);
                    Assert.NotNull(Contract.Column(spec.Inputs[input].Column));
                }

                Assert.Equal(kind["order"].Items.Count, spec.Order.Count);
                for (int step = 0; step < spec.Order.Count; step++)
                {
                    TestJson expected = kind["order"].Items[step];
                    Assert.Equal(expected["when"].AsString(), spec.Order[step].When);
                    Assert.Equal(expected["test"].AsString(), spec.Order[step].Test);
                    Assert.Equal(expected["rejection"].AsString(), spec.Order[step].Rejection);
                    Assert.Contains(spec.Order[step].Rejection, spec.Rejections);
                }

                Assert.Equal(kind["outputColumns"].Strings(), spec.OutputColumns);
                Assert.Equal(kind["result"].Strings(), spec.ResultFields);
                Assert.Equal(kind["rejections"].Strings(), spec.Rejections);
            }

            Assert.Null(Contract.RequestKind(null));
            Assert.Null(Contract.RequestKind(141440099));
            Assert.Equal(File["uncachedSupportCheck"].Strings(), TextRules.UncachedSupportCheck);
        }

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(2)]
        public void every_way_to_the_adoption_right_asks_the_building_blocks_of_the_contract(int index)
        {
            Assert.Equal(
                File["adoption"]["alternatives"].Items[index]["checks"].Strings(),
                TextRules.AdoptionAlternatives[index].Checks);
        }

        [Fact]
        public void the_building_block_for_a_text_without_a_version_is_the_one_of_the_contract()
        {
            var names = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (TestJson check in File["checks"].Items)
            {
                names.Add(check["code"].AsString(), check["name"].AsString());
            }

            foreach (AdoptionAlternative way in TextRules.AdoptionAlternatives)
            {
                foreach (string code in way.Checks)
                {
                    Assert.True(names.ContainsKey(code), "the contract has no building block " + code);
                }
            }

            Assert.Equal("no version of this text", names["K"]);
        }

        [Fact]
        public void the_defaults_the_guard_tolerates_are_those_of_the_contract()
        {
            TestJson named = File["requestRow"]["toleratedDefaults"];
            Assert.True(named != null, "the contract does not name requestRow.toleratedDefaults");
            IReadOnlyList<TestJson> tolerated = named.Items;
            Assert.Equal(TextRules.RequestToleratedDefaults.Count, tolerated.Count);
            for (int index = 0; index < tolerated.Count; index++)
            {
                Assert.Equal(TextRules.RequestToleratedDefaults[index].Key, tolerated[index]["column"].AsString());
                Assert.Equal(TextRules.RequestToleratedDefaults[index].Value, tolerated[index]["value"].AsBool());
            }
        }

        [Fact]
        public void the_requests_whose_result_step_asks_past_the_cache_are_those_of_the_contract()
        {
            TestJson named = File["resultStep"]["uncachedSupportCheck"];
            Assert.True(named != null, "the contract does not name resultStep.uncachedSupportCheck");
            Assert.Equal(named.Strings(), TextRules.ResultStepUncachedSupportCheck);
        }

        [Fact]
        public void every_setting_has_the_type_default_and_range_of_the_contract()
        {
            IReadOnlyList<TestJson> settings = File["settings"].Items;
            Assert.Equal(settings.Count, SettingSpecs.All.Count);
            for (int index = 0; index < settings.Count; index++)
            {
                TestJson setting = settings[index];
                SettingSpec spec = SettingSpecs.All[index];
                string path = setting["path"].AsString();
                Assert.Equal(path, spec.Path);
                Assert.Equal(setting["type"].AsString(), spec.Type);
                Assert.Equal(OptionalNumber(setting["min"]), spec.Min);
                Assert.Equal(OptionalNumber(setting["max"]), spec.Max);

                TestJson fallback = setting["default"];
                switch (spec.Type)
                {
                    case SettingSpec.Boolean:
                        Assert.True(Flag(fallback).Equals(spec.Default), path);
                        break;
                    case SettingSpec.Integer:
                        Assert.True(Number(fallback).Equals(spec.Default), path);
                        break;
                    case SettingSpec.Text:
                        Assert.True(fallback.AsString().Equals(spec.Default), path);
                        break;
                    case SettingSpec.List:
                        Assert.Empty(fallback.Items);
                        Assert.Null(spec.Default);
                        break;
                    default:
                        Assert.Fail(path + " has a type the code does not know: " + spec.Type);
                        break;
                }
            }
        }

        [Fact]
        public void every_step_is_registered_as_the_contract_says()
        {
            IReadOnlyList<TestJson> steps = File["steps"].Items;
            Assert.Equal(steps.Count, StepSpecs.All.Count);
            for (int index = 0; index < steps.Count; index++)
            {
                TestJson step = steps[index];
                StepSpec spec = StepSpecs.All[index];
                Assert.Equal(step["name"].AsString(), spec.Name);
                Assert.Equal(step["message"].AsString(), spec.Message);
                Assert.Equal(Number(step["stage"]), spec.Stage);
                Assert.Equal(step["mode"].AsString(), spec.Mode);
                Assert.Equal(StepSpec.Synchronous, spec.Mode);
                Assert.Equal(step["table"].AsString(), spec.Table);
                Assert.Equal(TextColumns.Table, spec.Table);
                Assert.Equal(step["availableFrom"].AsString(), spec.AvailableFrom);
                Assert.Same(spec, Contract.Step(spec.Message, spec.Stage, StepSpec.SynchronousMode, spec.Table));
            }

            Assert.Equal(
                new[] { StepSpecs.Guard, StepSpecs.Processing, StepSpecs.WriteProtection, StepSpecs.DeleteProtection, StepSpecs.RestoreBlock, StepSpecs.Result },
                Names(steps));
        }

        [Fact]
        public void searches_cleanup_and_the_smaller_rules_are_those_of_the_contract()
        {
            IReadOnlyList<TestJson> searches = File["searches"].Items;
            Assert.Equal(searches.Count, SearchSpecs.All.Count);
            for (int index = 0; index < searches.Count; index++)
            {
                TestJson search = searches[index];
                SearchSpec spec = SearchSpecs.All[index];
                Assert.Equal(search["name"].AsString(), spec.Name);
                Assert.Equal(search["usedBy"].Strings(), spec.UsedBy);
                Assert.Equal(search["path"].AsString(), spec.Path);
                Assert.Equal(search["prefix"].IsNull ? null : search["prefix"].AsString(), spec.Prefix);
                Assert.Equal(search["filters"].Strings(), spec.Filters);
                Assert.Equal(search["order"].AsString(), spec.Order);
                Assert.Equal(
                    search["most"].Kind == TestJsonKind.String && !IsDigits(search["most"].AsString())
                        ? LimitNamed(search["most"].AsString())
                        : Number(search["most"]),
                    spec.Most);
            }

            TestJson cleanup = File["cleanup"];
            Assert.Equal(CleanupSpecs.LockKey, cleanup["lockKey"].AsString());
            Assert.Equal(CleanupSpecs.Quota, cleanup["quota"].AsString());
            Assert.Equal(cleanup["protocol"].Strings(), CleanupSpecs.Protocol);
            Assert.Equal(Names(cleanup["state"].Items), CleanupSpecs.StateFields);
            Assert.Equal(cleanup["reported"]["all"].Strings(), CleanupSpecs.ReportedToAll);
            Assert.Equal(cleanup["reported"]["admin"].Strings(), CleanupSpecs.ReportedToAdmin);
            Assert.Equal(cleanup["phases"].Items.Count, CleanupSpecs.Phases.Count);
            for (int index = 0; index < CleanupSpecs.Phases.Count; index++)
            {
                TestJson phase = cleanup["phases"].Items[index];
                CleanupPhaseSpec spec = CleanupSpecs.Phases[index];
                Assert.Equal(phase["name"].AsString(), spec.Name);
                Assert.Equal(phase["keyPrefixes"].Strings(), spec.KeyPrefixes);
                Assert.Equal(phase["action"].AsString(), spec.Action);
                Assert.Equal(phase["availableFrom"].AsString(), spec.AvailableFrom);
                Assert.Equal(phase["when"].Strings(), spec.When);
            }

            Assert.Equal(File["fieldStateRank"].Items.Count, TextRules.FieldStateRank.Count);
            for (int index = 0; index < TextRules.FieldStateRank.Count; index++)
            {
                Assert.Equal(File["fieldStateRank"].Items[index]["when"].AsString(), TextRules.FieldStateRank[index].Key);
                Assert.Equal(File["fieldStateRank"].Items[index]["state"].AsString(), TextRules.FieldStateRank[index].Value);
            }

            TestJson adoption = File["adoption"];
            Assert.Equal(TextRules.AdoptionPrecondition, adoption["precondition"].AsString());
            Assert.Equal(adoption["conditions"].Strings(), TextRules.AdoptionConditions);
            Assert.Equal(adoption["alternatives"].Items.Count, TextRules.AdoptionAlternatives.Count);
            for (int index = 0; index < TextRules.AdoptionAlternatives.Count; index++)
            {
                TestJson alternative = adoption["alternatives"].Items[index];
                AdoptionAlternative spec = TextRules.AdoptionAlternatives[index];
                Assert.Equal(alternative["name"].AsString(), spec.Name);
                Assert.Equal(
                    alternative["savedWithinGraceOf"].IsNull ? null : alternative["savedWithinGraceOf"].AsString(),
                    spec.SavedWithinGraceOf);
            }

            TestJson row = File["requestRow"];
            Assert.Equal(row["clientColumns"].Strings(), TextRules.RequestClientColumns);
            Assert.Equal(row["pluginColumns"].Strings(), TextRules.RequestPluginColumns);
            Assert.Equal(row["contentColumns"].Strings(), TextRules.RequestContentColumns);
            Assert.Equal(File["serviceRows"]["writeOrder"].Strings(), TextRules.WriteOrder);
            Assert.Equal(File["serviceRows"]["writtenLocking"].Strings(), TextRules.WrittenLocking);
            Assert.Equal(File["resultStep"]["answersIf"].Strings(), TextRules.ResultStepAnswersIf);
            Assert.Equal(new[] { "a", "b", "c" }, new List<AdoptionAlternative>(TextRules.AdoptionAlternatives).ConvertAll(spec => spec.Name));

            Assert.Equal(File["rowKinds"].Items.Count, TextRules.RowKindSpecs.Count);
            for (int index = 0; index < TextRules.RowKindSpecs.Count; index++)
            {
                TestJson kind = File["rowKinds"].Items[index];
                RowKindSpec spec = TextRules.RowKindSpecs[index];
                Assert.Equal(kind["name"].AsString(), spec.Name);
                Assert.Equal(kind["owner"].AsString(), spec.Owner);
                Assert.Equal(kind["keyFormats"].Strings(), spec.KeyFormats);
                Assert.Equal(kind["required"].Strings(), spec.Required);
                Assert.Equal(kind["optional"].Strings(), spec.Optional);
                Assert.Equal(kind["expiry"].AsString(), spec.Expiry);
            }
        }

        [Fact]
        public void the_keys_the_code_builds_follow_the_formats_of_the_contract()
        {
            const string table = "account";
            const string field = "description";
            const string record = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
            const string user = "11111111-1111-4111-8111-111111111111";
            const string draft = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
            var now = new DateTime(2026, 3, 9, 23, 59, 59, DateTimeKind.Utc);
            var built = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                { "s|{table}|{field}", TextKeys.Settings(table, field) },
                { "f|{table}|{recordId}|{field}", TextKeys.FieldState(table, record, field) },
                { "d|{table}|{recordId}|{field}|{userId}", TextKeys.Draft(table, record, field, user) },
                { "dn|{userId}|{table}|{draftId}|{field}", TextKeys.UnboundDraft(user, table, draft, field) },
                { "r|{requestId}", TextKeys.Request(record) },
                { "x|cleanup", CleanupSpecs.LockKey },
                { "u|{userId}|{day}", TextKeys.Usage(user, now) },
            };

            var formats = new HashSet<string>(StringComparer.Ordinal);
            foreach (RowKindSpec kind in TextRules.RowKindSpecs)
            {
                foreach (string format in kind.KeyFormats)
                {
                    formats.Add(format);
                }
            }

            foreach (KeyValuePair<string, string> key in built)
            {
                Assert.Contains(key.Key, formats);
                string expected = key.Key
                    .Replace("{table}", table)
                    .Replace("{field}", field)
                    .Replace("{recordId}", record)
                    .Replace("{requestId}", record)
                    .Replace("{userId}", user)
                    .Replace("{draftId}", draft)
                    .Replace("{day}", "20260309");
                Assert.Equal(expected, key.Value);
                foreach (char character in key.Value)
                {
                    Assert.True(TextColumns.KeyAlphabet.IndexOf(character) >= 0, key.Value + " leaves the alphabet of keys");
                }
            }

            // The searches of the contract begin where the code says they do.
            Assert.Equal(
                SearchSpecs.DraftsOfField.Prefix.Replace("{table}", table).Replace("{recordId}", record).Replace("{field}", field),
                TextKeys.DraftsOfField(table, record, field));
            Assert.Equal(
                SearchSpecs.UnboundDraftsOfCreator.Prefix.Replace("{userId}", user).Replace("{table}", table),
                TextKeys.UnboundDraftsOfUserAndTable(user, table));
            Assert.Equal(
                SearchSpecs.UnboundDraftsOfCaller.Prefix.Replace("{userId}", user),
                TextKeys.UnboundDraftsOfUser(user));
        }

        private static void AssertChoice(
            string choice,
            string named,
            IReadOnlyList<KeyValuePair<string, int>> values,
            Type constants)
        {
            Assert.Equal(choice, named);
            IReadOnlyList<TestJson> options = File["choices"][choice].Items;
            Assert.Equal(options.Count, values.Count);
            for (int index = 0; index < options.Count; index++)
            {
                string name = options[index]["name"].AsString();
                Assert.Equal(name, values[index].Key);
                Assert.True(
                    Number(options[index]["value"]) == values[index].Value,
                    choice + " " + name + ": the contract says " + options[index]["value"].Text);

                string constant = string.Empty;
                foreach (string part in name.Split('.'))
                {
                    constant += char.ToUpperInvariant(part[0]) + part.Substring(1);
                }

                Assert.Equal(values[index].Value.ToString(CultureInfo.InvariantCulture), ConstantOf(constants, constant));
            }
        }

        private static void AssertErrors(TestJson expected, IReadOnlyList<ErrorSpec> actual)
        {
            Assert.Equal(expected.Items.Count, actual.Count);
            for (int index = 0; index < actual.Count; index++)
            {
                string code = expected.Items[index]["code"].AsString();
                Assert.Equal(code, actual[index].Code);
                Assert.Equal(expected.Items[index]["description"].AsString(), actual[index].Description);
                Assert.Equal(actual[index].Description, TextProtocolException.Describe(code));

                string constant = string.Empty;
                foreach (string part in code.Split('_'))
                {
                    constant += part.Substring(0, 1) + part.Substring(1).ToLowerInvariant();
                }

                Assert.Equal(code, ConstantOf(typeof(TextErrors), constant));
            }
        }

        private static string ConstantOf(Type type, string name)
        {
            System.Reflection.FieldInfo field = type.GetField(name);
            Assert.True(field != null && field.IsLiteral, type.Name + " has no constant " + name);
            return Convert.ToString(field.GetRawConstantValue(), CultureInfo.InvariantCulture);
        }

        private static int LimitNamed(string name)
        {
            foreach (KeyValuePair<string, int> limit in TextLimits.All)
            {
                if (limit.Key == name)
                {
                    return limit.Value;
                }
            }

            throw new InvalidOperationException("the contract names a limit the code does not have: " + name);
        }

        private static List<string> Names(IReadOnlyList<TestJson> items)
        {
            var names = new List<string>();
            foreach (TestJson item in items)
            {
                names.Add(item["name"].AsString());
            }

            return names;
        }

        private static bool IsDigits(string text)
        {
            int ignored;
            return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out ignored);
        }

        /// <summary>A yes/no of the file, however it is spelled.</summary>
        internal static bool Flag(TestJson value)
        {
            if (value.Kind == TestJsonKind.Boolean)
            {
                return value.AsBool();
            }

            Assert.True(
                value.Kind == TestJsonKind.String && (value.AsString() == "true" || value.AsString() == "false"),
                "not a yes/no: " + value.ToCompact());
            return value.AsString() == "true";
        }

        /// <summary>A number of the file, however it is spelled.</summary>
        internal static int Number(TestJson value)
        {
            if (value.Kind == TestJsonKind.Number)
            {
                return value.AsInt();
            }

            Assert.True(value.Kind == TestJsonKind.String && IsDigits(value.AsString()), "not a number: " + value.ToCompact());
            return int.Parse(value.AsString(), NumberStyles.None, CultureInfo.InvariantCulture);
        }

        private static int? OptionalNumber(TestJson value)
        {
            return value == null || value.IsNull ? (int?)null : Number(value);
        }
    }
}
