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
    ///
    /// The constants hold the whole contract, with everything later stages add to it. What
    /// the installed stage has of it is asked where the code tells the two apart.
    /// </summary>
    public sealed class TextContractTests
    {
        private static readonly TestJson File = ContractFile.AsOf("M3");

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
        /// The asynchronous step is left out: it marks once it delivers, and what it does is
        /// held against the shared vectors of the delivery.
        /// </summary>
        [Fact]
        public void the_steps_that_mark_the_own_writes_are_those_of_the_contract()
        {
            var marking = new List<string>();
            foreach (StepSpec step in StepSpecs.All)
            {
                if (step.Mode == StepSpec.Asynchronous)
                {
                    continue;
                }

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

            List<string> named = File["ownWrites"]["markedIn"].Strings();
            Assert.True(named.Remove(StepSpecs.Delivery), "the step that delivers marks what it writes");
            Assert.Equal(named, marking);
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
            AssertChoice("ayonto_channelstatus", ChannelStatuses.Choice, ChannelStatuses.All, typeof(ChannelStatuses));
            AssertChoice("ayonto_sharestatus", ShareStatuses.Choice, ShareStatuses.All, typeof(ShareStatuses));
            Assert.Equal(5, File["choices"].Members.Count);

            // The value the shared scenarios send as an unknown request kind stays unknown for good.
            Assert.Equal(new[] { "ayonto_requestkind" }, new List<KeyValuePair<string, TestJson>>(File["neverAssigned"].Members).ConvertAll(member => member.Key));
            Assert.Equal(RequestKinds.NeverAssigned, Number(Assert.Single(File["neverAssigned"]["ayonto_requestkind"].Items)));
            Assert.Null(Contract.RequestKind(RequestKinds.NeverAssigned));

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
                Assert.Equal(Stages.IsInstalled(kind["availableFrom"].AsString()), spec.IsAvailable);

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
            Assert.Equal(settings.Count, SettingSpecs.Defined.Count);
            for (int index = 0; index < settings.Count; index++)
            {
                TestJson setting = settings[index];
                SettingSpec spec = SettingSpecs.Defined[index];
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

        /// <summary>
        /// The stage is raised in one place. What the behaviour walks through follows from
        /// it: the settings it can read, the steps it answers and the phases of the clean-up.
        /// </summary>
        [Fact]
        public void the_installed_stage_has_what_the_contract_delivers_up_to_it()
        {
            Assert.Equal(Stages.All, ContractFile.Stages);
            Assert.Contains(RequestKindSpec.InstalledStage, Stages.All);
            TestJson installed = ContractFile.AsOf(RequestKindSpec.InstalledStage);
            Assert.Equal(Values(installed["settings"].Items, "path"), new List<SettingSpec>(SettingSpecs.All).ConvertAll(setting => setting.Path));
            Assert.Equal(Names(installed["steps"].Items), new List<StepSpec>(StepSpecs.All).ConvertAll(step => step.Name));
            Assert.Equal(Names(installed["cleanup"]["phases"].Items), new List<CleanupPhaseSpec>(CleanupSpecs.Phases).ConvertAll(phase => phase.Name));

            // The setting itself has no stage in the file: it is one of the first stage, or it was added with a later one.
            foreach (string stage in Stages.All)
            {
                var upTo = new List<string>();
                foreach (SettingSpec setting in SettingSpecs.Defined)
                {
                    if (Stages.Contains(stage, setting.AvailableFrom))
                    {
                        upTo.Add(setting.Path);
                    }
                }

                Assert.Equal(Values(ContractFile.AsOf(stage)["settings"].Items, "path"), upTo);
            }
        }

        [Fact]
        public void a_stage_has_itself_and_the_earlier_ones_and_nothing_else()
        {
            Assert.True(Stages.Contains("M1", "M1"));
            Assert.True(Stages.Contains("M3", "M1"));
            Assert.True(Stages.Contains("M2", "M2"));
            Assert.False(Stages.Contains("M1", "M2"));
            Assert.False(Stages.Contains("M2", "M3"));
            Assert.False(Stages.Contains("M3", "M4"));
            Assert.False(Stages.Contains("M3", "m1"));
            Assert.False(Stages.Contains("M3", null));
            Assert.False(Stages.Contains("M0", "M1"));
        }

        [Fact]
        public void every_step_is_registered_as_the_contract_says()
        {
            IReadOnlyList<TestJson> steps = File["steps"].Items;
            Assert.Equal(steps.Count, StepSpecs.Defined.Count);
            for (int index = 0; index < steps.Count; index++)
            {
                TestJson step = steps[index];
                StepSpec spec = StepSpecs.Defined[index];
                Assert.Equal(step["name"].AsString(), spec.Name);
                Assert.Equal(step["message"].AsString(), spec.Message);
                Assert.Equal(Number(step["stage"]), spec.Stage);
                Assert.Equal(step["mode"].AsString(), spec.Mode);
                Assert.Equal(step["table"].AsString(), spec.Table);
                Assert.Equal(TextColumns.Table, spec.Table);
                Assert.Equal(step["availableFrom"].AsString(), spec.AvailableFrom);
                Assert.Equal(step["filter"] == null ? new List<string>() : step["filter"].Strings(), spec.Filter);
                Assert.Equal(step["asyncAutoDelete"] != null && Flag(step["asyncAutoDelete"]), spec.AsyncAutoDelete);

                // A call is known by its mode too: the same message and stage in the other mode is no step of the contract.
                bool asynchronous = spec.Mode == StepSpec.Asynchronous;
                Assert.True(asynchronous || spec.Mode == StepSpec.Synchronous, spec.Name + " runs in no mode the code knows");
                int mode = asynchronous ? StepSpec.AsynchronousMode : StepSpec.SynchronousMode;
                Assert.Same(Stages.IsInstalled(spec.AvailableFrom) ? spec : null, Contract.Step(spec.Message, spec.Stage, mode, spec.Table));
                Assert.Null(Contract.Step(spec.Message, spec.Stage, 1 - mode, spec.Table));
                Assert.Null(Contract.Step(spec.Message, spec.Stage, 2, spec.Table));
            }

            Assert.Equal(
                new[]
                {
                    StepSpecs.Guard, StepSpecs.Processing, StepSpecs.WriteProtection, StepSpecs.DeleteProtection, StepSpecs.RestoreBlock, StepSpecs.Result,
                    StepSpecs.Delivery,
                },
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
            Assert.Equal(cleanup["phases"].Items.Count, CleanupSpecs.Defined.Count);
            for (int index = 0; index < CleanupSpecs.Defined.Count; index++)
            {
                TestJson phase = cleanup["phases"].Items[index];
                CleanupPhaseSpec spec = CleanupSpecs.Defined[index];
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
        public void the_words_of_the_delivery_are_those_of_the_contract()
        {
            TestJson delivery = File["mentionDelivery"];
            Assert.Equal(StepSpecs.Delivery, delivery["step"].AsString());
            Assert.Equal(delivery["order"].Strings(), DeliverySpecs.Order);
            Assert.Equal(Pairs(delivery["statusColumns"]), DeliverySpecs.StatusColumns);

            var starts = new List<KeyValuePair<string, string>>();
            foreach (KeyValuePair<string, int> start in DeliverySpecs.AtRegistration)
            {
                IReadOnlyList<KeyValuePair<string, int>> statuses = start.Key.StartsWith("share", StringComparison.Ordinal) ? ShareStatuses.All : ChannelStatuses.All;
                starts.Add(new KeyValuePair<string, string>(start.Key, NameOf(statuses, start.Value)));
            }

            Assert.Equal(Pairs(delivery["atRegistration"]), starts);

            Assert.Equal(2, delivery["data"].Members.Count);
            AssertFields(delivery["data"][DeliverySpecs.TextsPart], DeliverySpecs.TextFields);
            AssertFields(delivery["data"][DeliverySpecs.DeliveryPart], DeliverySpecs.DeliveryFields);

            IReadOnlyList<TestJson> codes = delivery["codes"].Items;
            Assert.Equal(codes.Count, DeliverySpecs.Codes.Count);
            for (int index = 0; index < codes.Count; index++)
            {
                DeliveryCodeSpec spec = DeliverySpecs.Codes[index];
                Assert.Equal(codes[index]["code"].AsString(), spec.Code);
                Assert.Equal(codes[index]["status"].AsString(), spec.Status);
                Assert.Equal(codes[index]["channels"].Strings(), spec.Channels);
                Assert.Equal(spec.Code, ConstantOf(typeof(DeliverySpecs), ConstantNameOf(spec.Code)));
                NumberOf(ChannelStatuses.All, spec.Status);
            }
        }

        [Fact]
        public void the_texts_and_links_of_a_message_are_those_of_the_contract()
        {
            TestJson delivery = File["mentionDelivery"];
            Assert.Equal(delivery["placeholders"].Strings(), DeliverySpecs.Placeholders);
            IReadOnlyList<TestJson> texts = delivery["defaultTexts"].Items;
            Assert.Equal(texts.Count, DeliverySpecs.DefaultTexts.Count);
            for (int index = 0; index < texts.Count; index++)
            {
                Assert.Equal(texts[index]["path"].AsString(), DeliverySpecs.DefaultTexts[index].Path);
                Assert.Equal(texts[index]["de"].AsString(), DeliverySpecs.DefaultTexts[index].German);
                Assert.Equal(texts[index]["en"].AsString(), DeliverySpecs.DefaultTexts[index].English);
            }

            var cuts = new List<KeyValuePair<string, int>>();
            foreach (KeyValuePair<string, string> cut in Pairs(delivery["cut"]))
            {
                cuts.Add(new KeyValuePair<string, int>(cut.Key, LimitNamed(cut.Value)));
            }

            Assert.Equal(cuts, DeliverySpecs.Cuts);
            Assert.Equal(DeliverySpecs.InAppActionGerman, delivery["inAppAction"]["de"].AsString());
            Assert.Equal(DeliverySpecs.InAppActionEnglish, delivery["inAppAction"]["en"].AsString());
            Assert.Equal(
                new[] { DeliverySpecs.InAppLink, DeliverySpecs.InAppLinkWithApp, DeliverySpecs.AbsoluteLink, DeliverySpecs.AbsoluteLinkWithApp },
                Pairs(delivery["links"]).ConvertAll(link => link.Value));
            Assert.Equal(new[] { "inApp", "inAppWithApp", "absolute", "absoluteWithApp" }, Pairs(delivery["links"]).ConvertAll(link => link.Key));
            Assert.Equal(DeliverySpecs.EmailHtml, delivery["emailHtml"].AsString());

            TestJson activity = delivery["emailConfirmation"]["activityStatus"];
            Assert.Equal(new List<TestJson>(activity["sent"].Items).ConvertAll(Number), DeliverySpecs.ActivitySent);
            Assert.Equal(new List<TestJson>(activity["failed"].Items).ConvertAll(Number), DeliverySpecs.ActivityFailed);

            Assert.Equal(DeliverySpecs.TeamsTable, delivery["teamsTable"]["logicalName"].AsString());
            Assert.Equal(
                new List<TestJson>(delivery["teamsTable"]["columns"].Items).ConvertAll(
                    column => new KeyValuePair<string, string>(column["logicalName"].AsString(), column["holds"].AsString())),
                DeliverySpecs.TeamsColumns);
        }

        [Fact]
        public void an_addition_goes_where_the_contract_says_and_nowhere_else()
        {
            const string text = "{\"list\":[{\"name\":\"a\",\"in\":[1]},{\"path\":\"b\"}],\"cases\":[[1],[2]],\"object\":{\"x\":1},\"additions\":[ADD]}";
            Func<string, string, string> with = (stage, addition) =>
            {
                TestJson whole = ContractFile.AsOf(TestJson.Parse(text.Replace("ADD", addition)), stage);
                return whole["list"].ToCompact() + whole["cases"].ToCompact() + whole["object"].ToCompact();
            };

            const string plain = "[{\"name\":\"a\",\"in\":[1]},{\"path\":\"b\"}][[1],[2]]{\"x\":1}";
            const string first = "{\"from\":\"M2\",\"path\":\"list/a/in\",\"at\":0,\"entry\":\"new\"}";
            Assert.Equal(plain, with("M1", first));
            Assert.Equal(plain.Replace("\"in\":[1]", "\"in\":[\"new\",1]"), with("M2", first));
            Assert.Equal(plain.Replace("\"in\":[1]", "\"in\":[\"new\",1]"), with("M3", first));
            Assert.Equal(plain.Replace("[2]]", "[2,true]]"), with("M2", "{\"from\":\"M2\",\"path\":\"cases/1\",\"at\":1,\"entry\":true}"));
            Assert.Equal(plain.Replace("{\"x\":1}", "{\"x\":1,\"y\":[]}"), with("M2", "{\"from\":\"M2\",\"path\":\"object\",\"name\":\"y\",\"entry\":[]}"));

            foreach (string wrong in new[]
            {
                "{\"from\":\"M2\",\"path\":\"list\",\"at\":3,\"entry\":1}",
                "{\"from\":\"M2\",\"path\":\"list/c\",\"at\":0,\"entry\":1}",
                "{\"from\":\"M2\",\"path\":\"nothing\",\"at\":0,\"entry\":1}",
                "{\"from\":\"M2\",\"path\":\"object\",\"name\":\"x\",\"entry\":1}",
                "{\"from\":\"M9\",\"path\":\"list\",\"at\":0,\"entry\":1}",
            })
            {
                Assert.Throws<InvalidOperationException>(() => with("M3", wrong));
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

                Assert.Equal(code, ConstantOf(typeof(TextErrors), ConstantNameOf(code)));
            }
        }

        private static void AssertFields(TestJson expected, IReadOnlyList<KeyValuePair<string, IReadOnlyList<string>>> actual)
        {
            Assert.Equal(expected.Members.Count, actual.Count);
            for (int index = 0; index < actual.Count; index++)
            {
                Assert.Equal(expected.Members[index].Key, actual[index].Key);
                Assert.Equal(expected.Members[index].Value.Strings(), actual[index].Value);
            }
        }

        /// <summary>`NOT_AVAILABLE` as the code writes it: `NotAvailable`.</summary>
        private static string ConstantNameOf(string code)
        {
            string constant = string.Empty;
            foreach (string part in code.Split('_'))
            {
                constant += part.Substring(0, 1) + part.Substring(1).ToLowerInvariant();
            }

            return constant;
        }

        private static List<KeyValuePair<string, string>> Pairs(TestJson value)
        {
            return new List<KeyValuePair<string, TestJson>>(value.Members).ConvertAll(
                member => new KeyValuePair<string, string>(member.Key, member.Value.AsString()));
        }

        private static string NameOf(IReadOnlyList<KeyValuePair<string, int>> values, int value)
        {
            foreach (KeyValuePair<string, int> named in values)
            {
                if (named.Value == value)
                {
                    return named.Key;
                }
            }

            throw new InvalidOperationException("no name for " + value.ToString(CultureInfo.InvariantCulture));
        }

        private static int NumberOf(IReadOnlyList<KeyValuePair<string, int>> values, string name)
        {
            foreach (KeyValuePair<string, int> named in values)
            {
                if (named.Key == name)
                {
                    return named.Value;
                }
            }

            throw new InvalidOperationException("no value for " + name);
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
            return Values(items, "name");
        }

        private static List<string> Values(IReadOnlyList<TestJson> items, string field)
        {
            var values = new List<string>();
            foreach (TestJson item in items)
            {
                values.Add(item[field].AsString());
            }

            return values;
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

    /// <summary>
    /// The contract as a stage has it. The file keeps every list the way the first stage
    /// delivered it and names what a later one adds under `additions`, each with its stage,
    /// its place and the entry (contract §15). `.github/scripts/text_contract.py` does the
    /// same for the Python tests.
    /// </summary>
    internal static class ContractFile
    {
        /// <summary>In the order they are delivered.</summary>
        public static readonly IReadOnlyList<string> Stages = new[] { "M1", "M2", "M3" };

        private static readonly string[] Identities = { "name", "path", "request" };

        public static TestJson AsOf(string stage)
        {
            return AsOf(TestData.Contract, stage);
        }

        public static TestJson AsOf(TestJson contract, string stage)
        {
            int until = Position(stage);
            TestJson whole = contract;
            foreach (TestJson addition in contract["additions"].Items)
            {
                if (Position(addition["from"].AsString()) <= until)
                {
                    whole = TestJson.Parse(With(whole, addition["path"].AsString().Split('/'), 0, addition));
                }
            }

            return whole;
        }

        private static int Position(string stage)
        {
            for (int index = 0; index < Stages.Count; index++)
            {
                if (Stages[index] == stage)
                {
                    return index;
                }
            }

            throw new InvalidOperationException("no stage of the contract: " + stage);
        }

        /// <summary>The value as text, with the addition in its place somewhere below it.</summary>
        private static string With(TestJson value, string[] path, int depth, TestJson addition)
        {
            bool here = depth == path.Length;
            if (value.Kind == TestJsonKind.Array)
            {
                List<string> items = new List<TestJson>(value.Items).ConvertAll(item => item.ToCompact());
                int at = here ? addition["at"].AsInt() : Find(value, path[depth]);
                if (at < 0 || at > items.Count || (!here && at == items.Count))
                {
                    throw Misplaced(addition);
                }

                if (here)
                {
                    items.Insert(at, addition["entry"].ToCompact());
                }
                else
                {
                    items[at] = With(value.Items[at], path, depth + 1, addition);
                }

                return "[" + string.Join(",", items) + "]";
            }

            string name = here ? addition["name"] == null ? null : addition["name"].AsString() : path[depth];
            if (value.Kind != TestJsonKind.Object || name == null || value.Has(name) == here)
            {
                throw Misplaced(addition);
            }

            var members = new List<string>();
            foreach (KeyValuePair<string, TestJson> member in value.Members)
            {
                bool down = !here && member.Key == name;
                members.Add("\"" + member.Key + "\":" + (down ? With(member.Value, path, depth + 1, addition) : member.Value.ToCompact()));
            }

            if (here)
            {
                members.Add("\"" + name + "\":" + addition["entry"].ToCompact());
            }

            return "{" + string.Join(",", members) + "}";
        }

        /// <summary>The entry with this name, or the one at this position where entries have none; -1 without one.</summary>
        private static int Find(TestJson list, string part)
        {
            for (int index = 0; index < list.Items.Count; index++)
            {
                foreach (string identity in Identities)
                {
                    TestJson named = list.Items[index][identity];
                    if (named != null)
                    {
                        if (named.Kind == TestJsonKind.String && named.AsString() == part)
                        {
                            return index;
                        }

                        break;
                    }
                }
            }

            int position;
            return int.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out position) ? position : -1;
        }

        private static InvalidOperationException Misplaced(TestJson addition)
        {
            return new InvalidOperationException("the contract has no place for this addition: " + addition.ToCompact());
        }
    }
}
