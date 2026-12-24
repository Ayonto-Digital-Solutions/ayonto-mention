using System;
using System.Collections.Generic;
using System.Text;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The check order of every request kind (contract §6.8). The orders are read from
    /// `contract.json`; this file only knows how to make one check fail. For every entry
    /// there is a case that breaks it alone, and for every pair of entries one that
    /// breaks both: the earlier one has to decide the code. A test counts the entries of
    /// the contract and demands a case for each.
    ///
    /// Every case also holds the sentence that carries the whole protocol: a rejection
    /// writes nothing but the request row. There are exactly two exceptions, and they are
    /// held here too: the lock on the usage row at `LIMIT_DAILY_BYTES` and at
    /// `LIMIT_INITIATOR_HOUR`.
    /// </summary>
    public sealed class TextRejectionTests
    {
        private const string Available = "available";

        /// <summary>Belongs to the delivery, and so do the tests of its order.</summary>
        private const string OfTheDelivery = "shares.revoke";

        private const string ForRecord = "recordId";
        private const string ForDraft = "draftId";
        private const string WithEnabled = "enabled";
        private const string Always = "always";

        /// <summary>The world a request is sent into, and what the request says.</summary>
        private sealed class Setup
        {
            public Setup(string variant)
            {
                World = new TextWorld();
                Variant = variant;
                Sender = TextWorld.Caller;
                Read = true;
                Write = true;
                Create = true;
                Markdown = TextWorld.Markdown;
                Sequence = 2;
                SettingsData = "{\"enabled\":true}";
            }

            public TextWorld World { get; }

            public string Variant { get; }

            public Guid Sender { get; set; }

            public bool Read { get; set; }

            public bool Write { get; set; }

            public bool Create { get; set; }

            public string Markdown { get; set; }

            public string Data { get; set; }

            public int Sequence { get; set; }

            public int? RequestSequence { get; set; }

            public int? RequestVersion { get; set; }

            public string SettingsData { get; set; }

            /// <summary>The draft the request is about, where the kind needs one.</summary>
            public FakeRow Draft { get; set; }
        }

        /// <summary>How to make one check of one kind fail: `kind|test`.</summary>
        private static readonly Dictionary<string, Action<Setup>> Breakers = new Dictionary<string, Action<Setup>>(StringComparer.Ordinal)
        {
            { "field.read|E", NotEnabled },
            { "field.read|U", NotSupported },
            { "field.read|L", s => s.Read = false },

            { "draft.save|E", NotEnabled },
            { "draft.save|U", NotSupported },
            { "draft.save|L", s => s.Read = false },
            { "draft.save|S", s => s.Write = false },
            { "draft.save|A", s => s.Create = false },
            { "draft.save|lengthAllowed", s => s.Markdown = new string('x', TextLimits.MarkdownMaxLength + 1) },
            {
                "draft.save|directoryUnambiguous",
                s => s.Data = "{\"directory\":[{\"name\":\"Kim\",\"userId\":\"" + TextWorld.Id(TextWorld.Other)
                    + "\"},{\"name\":\"Kim\",\"userId\":\"" + TextWorld.Id(TextWorld.Admin) + "\"}]}"
            },
            {
                "draft.save|sequenceNewer",
                s => s.Draft = s.Variant == ForDraft
                    ? s.World.UnboundDraft(TextWorld.Caller, "alt", "alt", sequence: 5)
                    : s.World.Draft(TextWorld.Caller, "alt", "alt", sequence: 5)
            },
            {
                "draft.save|draftsWithinLimit",
                s =>
                {
                    for (int index = 0; index < TextLimits.UnboundDraftsPerUser; index++)
                    {
                        s.World.UnboundDraft(TextWorld.Caller, "a", "a", OtherDraftId(index));
                    }
                }
            },
            { "draft.save|dailyBytesWithinLimit", s => s.World.Usage(TextWorld.Caller, TextLimits.DailyBytesPerUser - 10) },

            { "draft.commit|E", NotEnabled },
            { "draft.commit|U", NotSupported },
            { "draft.commit|L", s => s.Read = false },
            { "draft.commit|plainLengthAllowed", s => s.World.Record.Text[TextWorld.Field] = new string('x', TextLimits.MarkdownMaxLength + 1) },
            { "draft.commit|draftExists", s => s.World.Platform.RemoveRow(s.Draft.Id) },
            { "draft.commit|sequenceExpected", s => s.RequestSequence = 7 },
            { "draft.commit|baseVersionSame", s => s.RequestVersion = 3 },
            { "draft.commit|hashMatches", s => s.Draft.Values[TextColumns.PlainHash] = PlainText.Hash("etwas anderes") },
            { "draft.commit|adoptionRight", s => s.Write = false },
            {
                "draft.commit|versionCurrent",
                s => s.World.FieldState("Stand", s.World.Record.Text[TextWorld.Field], 4)
            },

            { "draft.bind|E", NotEnabled },
            { "draft.bind|U", NotSupported },
            { "draft.bind|L", s => s.Read = false },
            { "draft.bind|draftExists", s => s.World.Platform.RemoveRow(s.Draft.Id) },
            { "draft.bind|adoptionRight", s => s.Write = false },

            { "mention.register|E", NotEnabled },
            { "mention.register|U", NotSupported },
            { "mention.register|L", s => s.Read = false },
            { "mention.register|S", s => s.Write = false },
            { "mention.register|mentionsEnabled", MentionsOff },
            { "mention.register|recipientValid", s => s.World.Platform.User(TextWorld.Other).Active = false },
            { "mention.register|cooldownOver", s => s.World.Mention(TextWorld.Other, open: false, requestedOn: s.World.Now.AddMinutes(-59)) },
            { "mention.register|recipientsWithinLimit", s => s.World.OpenMentions(20) },
            {
                "mention.register|initiatorWithinLimit",
                s => s.World.Usage(TextWorld.Caller, 7).Values[TextColumns.Data] = "{\"mentions\":{\"hour\":19,\"count\":30}}"
            },

            { "settings.save|V", s => s.Sender = TextWorld.Caller },
            { "settings.save|U", NotSupported },
            { "settings.save|settingsValid", s => s.SettingsData = "{\"enabled\":true,\"mentions\":{\"graceSeconds\":61}}" },
            { "settings.save|settingsVersionExpected", s => s.RequestVersion = 9 },
        };

        /// <summary>
        /// Pairs that cannot both be broken: the later check has nothing to look at when
        /// the earlier one fails, or it holds by definition then.
        /// </summary>
        private static readonly HashSet<string> NotTogether = new HashSet<string>(StringComparer.Ordinal)
        {
            // A draft that exists is within the limit of drafts.
            "draft.save|sequenceNewer|draftsWithinLimit",

            // Without a draft there is no sequence, no base version, no hash and no editor.
            "draft.commit|draftExists|sequenceExpected",
            "draft.commit|draftExists|baseVersionSame",
            "draft.commit|draftExists|hashMatches",
            "draft.commit|draftExists|adoptionRight",
            "draft.commit|draftExists|versionCurrent",
            "draft.bind|draftExists|adoptionRight",
        };

        private static void NotEnabled(Setup setup)
        {
            setup.World.Platform.RemoveRow(
                setup.World.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Id);
        }

        private static void MentionsOff(Setup setup)
        {
            FakeRow settings = setup.World.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            if (settings != null)
            {
                settings.Values[TextColumns.Data] = "{\"enabled\":true}";
            }
        }

        private static void NotSupported(Setup setup)
        {
            setup.World.Account.Columns[TextWorld.Field].Secured = true;
        }

        private static string OtherDraftId(int index)
        {
            return "d0000000-0000-4000-8000-" + index.ToString("x12", System.Globalization.CultureInfo.InvariantCulture);
        }

        private static Setup Baseline(string kind, string variant)
        {
            var setup = new Setup(variant);
            switch (kind)
            {
                case "draft.commit":
                    setup.Draft = setup.World.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    break;
                case "draft.bind":
                    setup.Draft = setup.World.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    break;
                case "mention.register":
                    setup.World.EnableMentions();
                    break;
                case "settings.save":
                    setup.Sender = TextWorld.Admin;
                    break;
                default:
                    break;
            }

            return setup;
        }

        private static TextAnswer Send(string kind, Setup setup)
        {
            TextWorld world = setup.World;
            world.GrantHost(TextWorld.Caller, setup.Read, setup.Write, setup.Create);
            RowValues request;
            switch (kind)
            {
                case "field.read":
                    request = world.RecordRequest(RequestKinds.FieldRead);
                    break;
                case "draft.save":
                    request = setup.Variant == ForDraft
                        ? world.SaveUnboundDraft(setup.Markdown, TextWorld.Plain, TextWorld.DraftId, setup.Sequence)
                        : world.SaveDraft(setup.Markdown, TextWorld.Plain, setup.Sequence);
                    request[TextColumns.Data] = setup.Data;
                    break;
                case "draft.commit":
                    request = world.Commit(setup.RequestVersion, setup.RequestSequence);
                    break;
                case "draft.bind":
                    request = world.Bind();
                    break;
                case "mention.register":
                    request = world.Register(TextWorld.Other);
                    break;
                case "settings.save":
                    request = world.SaveSettings(setup.SettingsData, setup.RequestVersion);
                    break;
                default:
                    throw new InvalidOperationException("no request for " + kind);
            }

            return world.Send(setup.Sender, request);
        }

        private static IEnumerable<string> Variants(TestJson kind)
        {
            bool recordOrDraft = false;
            bool enabled = false;
            foreach (TestJson step in kind["order"].Items)
            {
                string when = step["when"].AsString();
                recordOrDraft |= when == ForRecord || when == ForDraft;
                enabled |= when == WithEnabled;
                Assert.True(
                    when == Always || when == ForRecord || when == ForDraft || when == WithEnabled,
                    "a condition this test does not know: " + when);
            }

            if (recordOrDraft)
            {
                return new[] { ForRecord, ForDraft };
            }

            return new[] { enabled ? WithEnabled : Always };
        }

        private static List<TestJson> Applicable(TestJson kind, string variant)
        {
            var steps = new List<TestJson>();
            foreach (TestJson step in kind["order"].Items)
            {
                string when = step["when"].AsString();

                // What this version delivers is available; the check cannot fail.
                if ((when == Always || when == variant) && step["test"].AsString() != Available)
                {
                    steps.Add(step);
                }
            }

            return steps;
        }

        private static bool IsInstalled(TestJson kind)
        {
            return Contract.RequestKind(TextContractTests.Number(kind["value"])).IsAvailable;
        }

        /// <summary>The kinds whose order is tested here.</summary>
        private static bool IsTestedHere(TestJson kind)
        {
            return IsInstalled(kind) && kind["name"].AsString() != OfTheDelivery;
        }

        private static TestJson Kind(string name)
        {
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                if (kind["name"].AsString() == name)
                {
                    return kind;
                }
            }

            throw new InvalidOperationException("no request kind " + name);
        }

        public static IEnumerable<object[]> Cases()
        {
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                string name = kind["name"].AsString();
                if (!IsTestedHere(kind))
                {
                    continue;
                }

                foreach (string variant in Variants(kind))
                {
                    List<TestJson> steps = Applicable(kind, variant);
                    for (int first = 0; first < steps.Count; first++)
                    {
                        string firstTest = steps[first]["test"].AsString();
                        yield return new object[] { name, variant, firstTest, string.Empty };
                        for (int second = first + 1; second < steps.Count; second++)
                        {
                            string secondTest = steps[second]["test"].AsString();
                            if (!NotTogether.Contains(name + "|" + firstTest + "|" + secondTest))
                            {
                                yield return new object[] { name, variant, firstTest, secondTest };
                            }
                        }
                    }
                }
            }
        }

        public static IEnumerable<object[]> InstalledKindsWithVariants()
        {
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                if (IsTestedHere(kind) && kind["order"].Items.Count > 0)
                {
                    foreach (string variant in Variants(kind))
                    {
                        yield return new object[] { kind["name"].AsString(), variant };
                    }
                }
            }
        }

        public static IEnumerable<object[]> KindsNotInstalled()
        {
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                if (!IsInstalled(kind))
                {
                    yield return new object[] { kind["name"].AsString() };
                }
            }
        }

        [Fact]
        public void every_check_the_contract_orders_has_a_case_and_no_case_is_left_over()
        {
            var needed = new HashSet<string>(StringComparer.Ordinal);
            int entries = 0;
            int notInstalled = 0;
            foreach (TestJson kind in TestData.InstalledContract["requestKinds"].Items)
            {
                string name = kind["name"].AsString();
                var named = new HashSet<string>(StringComparer.Ordinal);
                foreach (TestJson step in kind["order"].Items)
                {
                    Assert.True(named.Add(step["test"].AsString()), name + " orders " + step["test"].AsString() + " twice");
                    Assert.Contains(step["rejection"].AsString(), kind["rejections"].Strings());
                }

                // Every code a kind can reject with comes from a check of its order.
                foreach (string code in kind["rejections"].Strings())
                {
                    bool ordered = false;
                    foreach (TestJson step in kind["order"].Items)
                    {
                        ordered |= step["rejection"].AsString() == code;
                    }

                    Assert.True(ordered, name + " rejects with " + code + " without a check that says when");
                }

                if (!IsInstalled(kind))
                {
                    // Not installed: the first check ends every request, and that is the
                    // only one this version can reach (kind_not_installed below).
                    Assert.Equal("available", kind["order"].Items[0]["test"].AsString());
                    Assert.Equal(TextErrors.NotAvailable, kind["order"].Items[0]["rejection"].AsString());
                    notInstalled++;
                    continue;
                }

                if (!IsTestedHere(kind))
                {
                    continue;
                }

                foreach (TestJson step in kind["order"].Items)
                {
                    if (step["test"].AsString() == Available)
                    {
                        continue;
                    }

                    entries++;
                    string key = name + "|" + step["test"].AsString();
                    Assert.True(Breakers.ContainsKey(key), "no case for " + key + " (" + step["rejection"].AsString() + ")");
                    needed.Add(key);
                }
            }

            Assert.Equal(entries, Breakers.Count);
            foreach (string key in Breakers.Keys)
            {
                Assert.True(needed.Contains(key), "a case for a check the contract does not order: " + key);
            }

            // And every case is run: alone, and with every later check of its kind.
            var run = new HashSet<string>(StringComparer.Ordinal);
            foreach (object[] one in Cases())
            {
                run.Add(one[0] + "|" + one[2]);
            }

            Assert.Equal(needed, run);
            Assert.Equal(3, notInstalled);
            Assert.True(entries >= 30, "the contract orders only " + entries + " checks");
        }

        [Theory]
        [MemberData(nameof(InstalledKindsWithVariants))]
        public void with_nothing_broken_the_request_is_done(string kind, string variant)
        {
            Send(kind, Baseline(kind, variant)).AssertDone();
        }

        [Theory]
        [MemberData(nameof(Cases))]
        public void the_first_failing_check_decides_and_nothing_is_written(string kind, string variant, string first, string second)
        {
            Setup setup = Baseline(kind, variant);
            Breakers[kind + "|" + first](setup);
            if (second.Length > 0)
            {
                Breakers[kind + "|" + second](setup);
            }

            string expected = null;
            foreach (TestJson step in Applicable(Kind(kind), variant))
            {
                if (step["test"].AsString() == first)
                {
                    expected = step["rejection"].AsString();
                }
            }

            Assert.NotNull(expected);
            TextWorld world = setup.World;
            FakeRow usageBefore = world.UsageRow(TextWorld.Caller);
            string usageVersion = usageBefore == null ? null : usageBefore.Version;
            RowValues usedBefore = usageBefore == null ? null : usageBefore.Values.Copy();
            Func<FakeRow, bool> allButUsage = row => row.Kind != RowKinds.Request && row.Kind != RowKinds.Usage;
            string serviceRows = world.ServiceRows();
            string withoutUsage = world.Platform.Fingerprint(allButUsage);

            TextAnswer answer = Send(kind, setup);
            answer.AssertRejected(expected);

            // What is stored of a rejection: status, code, expiry. No content, no result.
            FakeRow stored = world.Platform.Row(answer.Id);
            Assert.Equal(RequestStatuses.Rejected, stored.Values.Number(TextColumns.RequestStatus));
            Assert.Equal(expected, stored.Values.Text(TextColumns.ErrorCode));
            Assert.Equal(world.Now.AddMinutes(TextLimits.RequestTtlMinutes), stored.Values.Time(TextColumns.ExpiresOn));
            foreach (string content in TextRules.RequestContentColumns)
            {
                Assert.False(stored.Values.Has(content), content + " stayed in the request row");
            }

            if (expected == TextErrors.DraftOutdated)
            {
                // The one rejection that stores something: the sequence number that is there.
                int there = setup.Draft.Values.Number(TextColumns.Sequence).Value;
                Assert.Equal("{\"sequence\":" + there + "}", stored.Values.Text(TextColumns.Result));
                Assert.Equal(there, answer.Result["sequence"].AsInt());
            }
            else
            {
                Assert.False(stored.Values.Has(TextColumns.Result), "a rejection stored a result");
                Assert.Null(answer.ResultText);
            }

            TestJson exceptions = TestData.InstalledContract["requestRow"]["rejectionWrites"]["exceptions"];
            Assert.Equal(2, exceptions.Members.Count);
            if (exceptions.Has(expected))
            {
                // The exceptions: the request had to lock the usage row before it could
                // know. The row was written, its counts were not.
                FakeRow usage = world.UsageRow(TextWorld.Caller);
                Assert.Equal(usageBefore.Id, usage.Id);
                Assert.NotEqual(usageVersion, usage.Version);
                Assert.Equal(usedBefore.Number(TextColumns.Size), usage.Values.Number(TextColumns.Size));
                Assert.Equal(usedBefore.Text(TextColumns.Data), usage.Values.Text(TextColumns.Data));
                Assert.Equal(world.Now, usage.Values.Time(TextColumns.SavedOn));
                Assert.Equal(withoutUsage, world.Platform.Fingerprint(allButUsage));
            }
            else
            {
                Assert.Equal(serviceRows, world.ServiceRows());
            }
        }

        [Theory]
        [MemberData(nameof(KindsNotInstalled))]
        public void a_kind_that_is_not_installed_is_rejected_before_anything_else_is_looked_at(string name)
        {
            // Everything else a later check could object to is wrong as well.
            var world = new TextWorld(enabled: false);
            world.Account.Columns[TextWorld.Field].Secured = true;
            world.GrantHost(TextWorld.Caller, false, false, false);

            TestJson kind = Kind(name);
            RowValues request = world.Request(TextContractTests.Number(kind["value"]));
            bool oneOfSet = false;
            foreach (TestJson input in kind["input"].Items)
            {
                string column = input["column"].AsString();
                string need = input["need"].AsString();
                if (need == "optional" || (need == "oneOf" && oneOfSet))
                {
                    continue;
                }

                oneOfSet |= need == "oneOf";
                request[column] = ValueFor(column);
            }

            string before = world.Platform.Fingerprint();
            TextAnswer answer = world.Send(TextWorld.Caller, request);
            answer.AssertRejected(TextErrors.NotAvailable);
            Assert.Null(answer.ResultText);
            Assert.Equal(before, world.Platform.Fingerprint(row => row.Id != answer.Id));

            // No service call but the two counts of open requests and the read of the row.
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.True(
                    call.StartsWith("rows.query by owner", StringComparison.Ordinal)
                        || call == "rows.query by id top=1"
                        || call == "metadata.keyindex",
                    "a kind that is not installed led to: " + call);
            }

            // A computed kind that is not installed is not computed at the retrieve either.
            foreach (string column in kind["outputColumns"].Strings())
            {
                Assert.Null(answer.Row[column]);
            }
        }

        private static object ValueFor(string column)
        {
            switch (column)
            {
                case TextColumns.RecordTable:
                    return TextWorld.Table;
                case TextColumns.SourceField:
                    return TextWorld.Field;
                case TextColumns.RecordId:
                    return TextWorld.RecordId;
                case TextColumns.DraftId:
                    return TextWorld.DraftId;
                case TextColumns.RecipientUserId:
                    return TextWorld.Id(TextWorld.Other);
                case TextColumns.Content:
                    return Convert.ToBase64String(Encoding.UTF8.GetBytes("kein Bild"));
                case TextColumns.ContentHash:
                    return PlainText.Hash("kein Bild");
                default:
                    throw new InvalidOperationException("the test has no value for the input " + column);
            }
        }
    }
}
