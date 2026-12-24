using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The one clock (contract, `clock`): the shell reads UTC once per step and hands it
    /// in. The steps cut it to whole seconds, which is what the platform stores, so that a
    /// time the plug-in writes reads back as the time it compared with. Nothing else in
    /// the request plug-in reads a clock, and nothing in it steers by a caught fault.
    /// </summary>
    public sealed class TextClockTests
    {
        private static bool IsRequestSource(KeyValuePair<string, string> source)
        {
            return source.Key == "TextRequestPlugin.cs"
                || source.Value.Contains("namespace Ayonto.Mention.Ingest.TextRequests");
        }

        [Fact]
        public void every_time_a_request_writes_is_the_whole_second_of_its_step()
        {
            var world = new TextWorld();
            DateTime second = world.Now;
            Assert.Equal(0, second.Ticks % TimeSpan.TicksPerSecond);
            world.Platform.Now = second.AddMilliseconds(750).AddTicks(123);

            TextAnswer saved = world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain));
            saved.AssertDone();
            Assert.Equal(second.AddMinutes(TextLimits.RequestTtlMinutes), saved.Row.Time(TextColumns.ExpiresOn));
            FakeRow draft = world.DraftRow(TextWorld.Caller);
            Assert.Equal(second, draft.Values.Time(TextColumns.SavedOn));
            Assert.Equal(second.AddHours(TextLimits.DraftTtlHours), draft.Values.Time(TextColumns.ExpiresOn));

            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            Assert.Equal(second, world.FieldStateRow().Values.Time(TextColumns.SavedOn));

            // The limit of the request row is the whole second too: at 10 minutes sharp it is dead.
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("current", read.Result["state"].AsString());
            world.Platform.Now = second.AddMinutes(TextLimits.RequestTtlMinutes).AddMilliseconds(1);
            Assert.Null(new TextAnswer(read.Id, world.Platform.Retrieve(TextWorld.Caller, read.Id)).ResultText);
        }

        [Fact]
        public void only_the_shell_reads_a_clock()
        {
            var clock = new Regex(
                "DateTime\\s*\\.\\s*(UtcNow|Now|Today)\\b|DateTimeOffset|Stopwatch|TickCount",
                RegexOptions.CultureInvariant);
            var utcNow = new Regex("DateTime\\s*\\.\\s*UtcNow\\b", RegexOptions.CultureInvariant);
            int seen = 0;
            foreach (KeyValuePair<string, string> source in TestData.IngestSources())
            {
                if (!IsRequestSource(source))
                {
                    continue;
                }

                seen++;
                if (source.Key == "TextRequestPlugin.cs")
                {
                    int reads = utcNow.Matches(source.Value).Count;
                    Assert.True(reads == 1, "the shell reads the clock " + reads + " times");
                    continue;
                }

                Assert.DoesNotMatch(clock, source.Value);
            }

            Assert.True(seen >= 20, "the scan found only " + seen + " sources of the request plug-in");
        }

        [Fact]
        public void nothing_but_the_shell_the_steps_and_the_row_adapter_catches_anything()
        {
            // §6.5: no procedure throws, and the plug-in never steers by a caught fault. A
            // failed service call ends the request. Three places catch, each only to turn
            // one exception into another: the shell, the steps, and the adapter that names
            // the one expected conflict. The shell catches one thing more, a failure of the
            // trace itself, which must change nothing.
            //
            // The delivery is the other world: it runs outside a transaction and has to end
            // well whatever fails (§10.2), so it goes on after a failed call. All of that
            // happens in one place, `Attempt` in DeliveryStep.cs. Its adapter gives the fault
            // of the platform a name the core can read, and decides nothing by it.
            var allowed = new HashSet<string>(StringComparer.Ordinal)
            {
                "TextRequestPlugin.cs",
                "TextRequestSteps.cs",
                "PlatformTextRows.cs",
                "DeliveryStep.cs",
                "PlatformDelivery.cs",
            };
            var catches = new Regex("\\bcatch\\s*[({]", RegexOptions.CultureInvariant);
            var found = new HashSet<string>(StringComparer.Ordinal);
            foreach (KeyValuePair<string, string> source in TestData.IngestSources())
            {
                if (IsRequestSource(source) && catches.IsMatch(source.Value))
                {
                    found.Add(source.Key);
                }
            }

            Assert.True(allowed.SetEquals(found), "these sources catch: " + string.Join(", ", found));
        }

        [Fact]
        public void the_adapters_hand_the_words_of_the_platform_on_and_decide_nothing_the_contract_decides()
        {
            // The adapters are compiled only with the SDK, so no test here runs them. What
            // the contract decides therefore must not be decided in them: which table and
            // column is supported, which fault is the expected conflict, what a missing
            // privilege name means, which of two ids holds. Those decisions have their
            // place in the core, where the tests reach them.
            Dictionary<string, string> sources = TestData.IngestSources();

            string metadata = sources["PlatformMetadata.cs"];
            foreach (string word in new[]
            {
                "HostTableKind", "HostColumnKind", "RichText", "\"Virtual\"", "\"Elastic\"", "\"Standard\"",
                "\"Activity\"", "OrganizationOwned", "\"String\"", "\"Memo\"", "\"createdby\"",
            })
            {
                Assert.DoesNotContain(word, metadata);
            }

            Assert.DoesNotMatch(new Regex("new HostColumn\\b(?!Facts)"), metadata);
            Assert.Contains("new HostColumnFacts", metadata);
            Assert.Contains("HostColumn.AuditColumns", metadata);

            string rows = sources["PlatformTextRows.cs"];
            Assert.DoesNotMatch(new Regex("0x[0-9A-Fa-f]{6,}"), rows);
            Assert.Contains("RowConflicts.IsExpected(write, fault.Detail.ErrorCode)", rows);
            int whens = new Regex("when \\(IsConflict\\(RowWrite\\.(Create|Update|Delete), fault\\)\\)").Matches(rows).Count;
            int catches = new Regex("\\bcatch\\b").Matches(rows).Count;
            Assert.True(whens == 4 && catches == 4, "the row adapter catches " + catches + " times, " + whens + " of them for the expected conflict");

            // A write that depends on a row version always names one: there is one plain
            // update, the locking one, and no plain delete.
            int checkedWrites = new Regex("ConcurrencyBehavior\\.IfRowVersionMatches").Matches(rows).Count;
            int plainUpdates = new Regex("_system\\.Update\\(").Matches(rows).Count;
            Assert.True(checkedWrites == 2 && plainUpdates == 1, checkedWrites + " checked writes, " + plainUpdates + " plain updates");
            Assert.DoesNotContain("_system.Delete(", rows);
            Assert.DoesNotContain("== null", rows.Substring(rows.IndexOf("public void Update(", StringComparison.Ordinal)).Replace("fault.Detail != null", string.Empty));

            string rights = sources["PlatformRights.cs"];
            Assert.DoesNotContain("IsNullOrEmpty", rights);
            Assert.DoesNotContain("TryParse", rights);
            Assert.DoesNotContain("new RecordAccess(false", rights);

            string values = sources["PlatformValues.cs"];
            Assert.Contains("return StepCall.TargetWithId(FromEntity(target), target == null ? Guid.Empty : target.Id);", values);
        }
    }
}
