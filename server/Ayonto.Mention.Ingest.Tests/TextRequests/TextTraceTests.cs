using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The error text and the trace (contract §6.12). The message of an exception is
    /// `AYONTO_TEXT|CODE|detail`, with nothing variable in it but the column name at
    /// `PROTOCOL_FIELDS`. The trace never holds content: no Markdown, no plain text, no
    /// hash, no directory, no settings and no names.
    /// </summary>
    public sealed class TextTraceTests
    {
        // Everything the requests below carry as content has one of these words in it.
        private static readonly string[] Secrets = { "GEHEIM", "Vertraulich", "Musterfrau", "geheim.example.com" };

        private static readonly Regex Line = new Regex(
            "^ayonto_text step=(guard|processing|writeProtection|deleteProtection|restoreBlock|result|none)"
            + "( kind=[a-z]+\\.[a-z]+)?"
            + "( request=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?"
            + "( code=[A-Z][A-Z0-9_]*)?"
            + "( type=[A-Za-z][A-Za-z0-9]*)?"
            + " ms=[0-9]+$",
            RegexOptions.CultureInvariant);

        private static void AssertNoContent(TextWorld world, IEnumerable<string> more)
        {
            var texts = new List<string>(world.Platform.Trace);
            texts.AddRange(more);
            foreach (string text in texts)
            {
                foreach (string secret in Secrets)
                {
                    Assert.DoesNotContain(secret, text, StringComparison.OrdinalIgnoreCase);
                }

                Assert.DoesNotContain(PlainText.Hash("GEHEIM"), text);
                Assert.DoesNotContain(TextWorld.RecordId, text);
                Assert.DoesNotContain(TextWorld.Id(TextWorld.Caller), text);
                Assert.DoesNotContain(TextWorld.Id(TextWorld.Other), text);
                Assert.DoesNotContain("account", text);
                Assert.DoesNotContain("description", text);
            }
        }

        [Fact]
        public void the_trace_names_step_kind_request_code_and_duration_and_nothing_else()
        {
            var world = new TextWorld();
            world.Record.Text[TextWorld.Field] = "GEHEIM";
            string directory = "{\"directory\":[{\"name\":\"Erika Musterfrau\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"}]}";
            var errors = new List<string>();
            var requests = new HashSet<string>(StringComparer.Ordinal);
            Action<Guid, RowValues> send = (user, request) =>
            {
                requests.Add(TextKeys.IdText((Guid)request[TextColumns.PrimaryId]));
                try
                {
                    world.Send(user, request);
                }
                catch (FakeRequestError error)
                {
                    for (Exception inner = error; inner != null; inner = inner.InnerException)
                    {
                        if (inner is TextProtocolException)
                        {
                            errors.Add(inner.Message);
                            errors.Add(((TextProtocolException)inner).TraceLine(3));
                        }
                    }
                }
            };

            // Done, rejected and refused, with content in every place content can stand.
            send(TextWorld.Admin, world.SaveSettings(
                "{\"enabled\":true,\"images\":{\"allowedHosts\":[\"geheim.example.com\"]},\"mentions\":{\"enabled\":true,\"inApp\":{\"title\":\"Vertraulich\"}},"
                + "\"templates\":[{\"id\":\"99999999-9999-4999-8999-999999999999\",\"name\":\"Vertraulich\",\"markdown\":\"GEHEIM\"}]}"));
            send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead));
            send(TextWorld.Caller, world.SaveDraft("**GEHEIM**", "GEHEIM").Set(TextColumns.Data, directory));
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            send(TextWorld.Caller, world.SaveDraft("**GEHEIM** Vertraulich", "GEHEIM", 1).Set(TextColumns.Data, directory));
            send(TextWorld.Caller, world.Commit());
            send(TextWorld.Caller, world.SaveUnboundDraft("**GEHEIM**", "GEHEIM").Set(TextColumns.Data, directory));
            send(TextWorld.Caller, world.Bind());
            send(TextWorld.Caller, world.Register(TextWorld.Other));
            send(TextWorld.Caller, world.Register(TextWorld.Other));
            send(TextWorld.Caller, world.Register(TextWorld.Caller));
            send(TextWorld.Stranger, world.RecordRequest(RequestKinds.FieldRead));
            send(TextWorld.Caller, world.SaveSettings("{\"mentions\":{\"inApp\":{\"title\":\"Vertraulich\"}}}"));
            send(TextWorld.Admin, world.SaveSettings("{\"Vertraulich\":\"GEHEIM\"}"));
            send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));

            // Violations of the protocol, with content where the message could pick it up.
            send(TextWorld.Caller, world.SaveDraft("GEHEIM", "GEHEIM").Set(TextColumns.PlainHash, "GEHEIM"));
            send(TextWorld.Caller, world.SaveDraft("GEHEIM", "GEHEIM").Set(TextColumns.Data, "{\"directory\":[{\"name\":\"Erika Musterfrau\"}]}"));
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead).Set("Erika Musterfrau", "GEHEIM"));
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.RecordTable, "GEHEIM"));
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Name, "Vertraulich"));
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Result, "GEHEIM"));

            send(TextWorld.Caller, world.Register(TextWorld.Other).Set(TextColumns.RecipientUserId, "Erika Musterfrau"));

            // A call that fails inside the platform, whose own message quotes content.
            world.Platform.FailWhen = call => call.StartsWith("hosts.query", StringComparison.Ordinal);
            send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            world.Platform.FailWhen = null;

            // Changes and deletes of rows that are not requests.
            FakeRow fieldState = world.FieldStateRow();
            Assert.NotNull(fieldState);
            Assert.Throws<FakeRequestError>(() => world.Platform.Update(TextWorld.Admin, fieldState.Id, new RowValues().Set(TextColumns.Markdown, "GEHEIM")));
            Assert.Throws<FakeRequestError>(() => world.Platform.Delete(TextWorld.Admin, fieldState.Id));
            Assert.Throws<FakeRequestError>(() => world.Platform.Restore(TextWorld.Admin, fieldState.Id));

            // A retrieve of a row that is no request, by the one who owns it: the result
            // step runs for it too, and its line names no id.
            FakeRow planted = world.Platform.AddRow(
                RowKinds.Draft,
                TextKeys.Draft(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(TextWorld.Stranger)),
                TextWorld.Stranger,
                new RowValues().Set(TextColumns.Markdown, "GEHEIM"));
            int before = world.Platform.Trace.Count;
            Assert.Equal("GEHEIM", world.Platform.Retrieve(TextWorld.Stranger, planted.Id).Text(TextColumns.Markdown));
            Assert.Equal(before + 1, world.Platform.Trace.Count);
            Assert.DoesNotContain("request=", world.Platform.Trace[before]);
            Assert.DoesNotContain(TextKeys.IdText(planted.Id), world.Platform.Trace[before]);

            Assert.True(world.Platform.Trace.Count > 60, "only " + world.Platform.Trace.Count + " trace lines");
            Assert.True(errors.Count >= 12, "only " + errors.Count + " error texts");
            AssertNoContent(world, errors);

            // Every line has the one form, and every id in it is the id of a request row.
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (string line in world.Platform.Trace)
            {
                Match match = Line.Match(line);
                Assert.True(match.Success, "a trace line of another form: " + line);
                seen.Add(match.Groups[1].Value);
                if (match.Groups[3].Success)
                {
                    Assert.Contains(match.Groups[3].Value.Substring(" request=".Length), requests);
                }

                if (match.Groups[5].Success)
                {
                    Assert.Equal(" code=" + TextErrors.Internal, match.Groups[4].Value);
                }
            }

            foreach (string step in new[] { "guard", "processing", "writeProtection", "deleteProtection", "restoreBlock", "result" })
            {
                Assert.Contains(step, seen);
            }
        }

        [Fact]
        public void an_unexpected_error_is_named_by_its_type_and_never_by_its_text()
        {
            var world = new TextWorld();
            world.Platform.FailWhen = call => call.StartsWith("hosts.query", StringComparison.Ordinal);
            string before = world.Platform.Fingerprint();
            FakeRequestError error = world.Refused(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal(TextErrors.Internal, error.PluginCode);
            Assert.Equal(TextProtocolException.Describe(TextErrors.Internal), error.PluginDetail);
            Assert.Equal(before, world.Platform.Fingerprint());

            var refused = (TextProtocolException)error.InnerException;
            Assert.IsType<FakeFault>(refused.InnerException);
            Assert.DoesNotContain(refused.InnerException.Message, refused.Message);
            Assert.Equal("AYONTO_TEXT|INTERNAL|" + TextProtocolException.Describe(TextErrors.Internal), refused.Message);
            Assert.Matches("^ayonto_text step=processing kind=field\\.read request=[0-9a-f-]{36} code=INTERNAL type=FakeFault ms=7$", refused.TraceLine(7));
            Assert.Equal(TextErrors.Internal, refused.Code);
            Assert.Equal(StepSpecs.Processing, refused.Report.Step);
            Assert.Equal("field.read", refused.Report.RequestKind);
        }

        [Fact]
        public void the_shell_writes_to_the_trace_only_where_a_failure_of_the_trace_changes_nothing()
        {
            // A tracing service that throws must not turn a step that is done into a failed
            // one, nor a refusal into an error without the form of the contract. The shell
            // is compiled only with the SDK, so this looks at its source: one place writes
            // to the trace, and it catches whatever comes of it.
            string shell = TestData.IngestSources()["TextRequestPlugin.cs"];
            int writes = new Regex("\\.Trace\\(").Matches(shell).Count;
            Assert.True(writes == 1, "the shell writes to the trace in " + writes + " places");

            int helper = shell.IndexOf("private static void Note(ITracingService trace, string line)", StringComparison.Ordinal);
            Assert.True(helper > 0, "no helper for the trace");
            Assert.Matches(
                new Regex("^[^}]*\\{\\s*try\\s*\\{\\s*trace\\.Trace\\(\"\\{0\\}\", line\\);\\s*\\}\\s*catch \\(Exception\\)\\s*\\{[^}]*\\}\\s*\\}"),
                shell.Substring(helper));

            // The step that went well, the refusal, and the unexpected error.
            int notes = new Regex("\\bNote\\(trace, ").Matches(shell).Count;
            Assert.True(notes == 3, "the shell notes " + notes + " times");
        }

        [Fact]
        public void the_steps_read_their_durations_from_the_watch_of_the_shell()
        {
            // One watch for the line and for the channels in it. The shell is compiled only
            // with the SDK, so this looks at its source.
            string shell = TestData.IngestSources()["TextRequestPlugin.cs"];
            Assert.Single(new Regex("Stopwatch\\.StartNew\\(\\)").Matches(shell));
            Assert.Contains("Run(context, factory, now, () => watch.ElapsedMilliseconds)", shell);
            Assert.Contains("ElapsedMilliseconds = elapsedMilliseconds,", shell);
        }

        [Fact]
        public void every_code_arrives_in_the_form_the_control_reads()
        {
            var pattern = new Regex(TestData.Contract["errors"]["codePattern"].AsString());
            var world = new TextWorld();
            foreach (TestJson error in TestData.Contract["errors"]["guard"].Items)
            {
                string code = error["code"].AsString();
                string sentence = error["description"].AsString();
                var thrown = new TextProtocolException(code);
                Assert.Equal("AYONTO_TEXT|" + code + "|" + sentence, thrown.Message);
                Assert.Equal(code, thrown.Code);

                // The platform puts text of its own before and behind it.
                Match match = pattern.Match("Fehler 0x80040265: " + thrown.Message + " (Korrelation 1234)");
                Assert.True(match.Success, code);
                Assert.Equal(code, match.Groups[1].Value);

                // Nothing variable: no digit run that could be an id, a value or a time.
                Assert.DoesNotMatch("[0-9]{4}", sentence);
                Assert.DoesNotContain("|", sentence);
            }

            // The column at PROTOCOL_FIELDS, and only a logical name.
            Assert.Equal(
                "AYONTO_TEXT|PROTOCOL_FIELDS|" + TextProtocolException.Describe(TextErrors.ProtocolFields) + " (ayonto_markdown)",
                new TextProtocolException(TextErrors.ProtocolFields, TextColumns.Markdown).Message);

            // A transport error carries no code of the plug-in.
            FakeRequestError noRole = Assert.Throws<FakeRequestError>(() =>
            {
                world.Platform.AddUser(new Guid("55555555-5555-4555-8555-555555555555"), role: false);
                world.Platform.Create(new Guid("55555555-5555-4555-8555-555555555555"), world.ColumnRequest(RequestKinds.SettingsRead));
            });
            Assert.Null(noRole.PluginCode);
            Assert.DoesNotMatch(pattern, noRole.Message);
        }

        [Fact]
        public void an_expected_conflict_and_an_unexpected_error_have_different_codes()
        {
            // A service row that is gone when the plug-in deletes it: the expected conflict.
            var conflict = new TextWorld();
            conflict.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            FakeRow draft = conflict.DraftRow(TextWorld.Caller);
            bool done = false;
            conflict.Platform.BeforeCall = call =>
            {
                if (!done && call.StartsWith("rows.delete draft", StringComparison.Ordinal))
                {
                    done = true;
                    conflict.Platform.RemoveRow(draft.Id);
                }
            };
            string before = conflict.Platform.Fingerprint(row => row.Id != draft.Id);
            FakeRequestError gone = conflict.Refused(TextWorld.Caller, conflict.Commit());
            Assert.Equal(TextErrors.ConcurrentUpdate, gone.PluginCode);
            Assert.Equal(before, conflict.Platform.Fingerprint());
            Assert.Null(conflict.FieldStateRow());
            Assert.Contains("code=" + TextErrors.ConcurrentUpdate, conflict.Platform.Trace[conflict.Platform.Trace.Count - 1]);
            Assert.DoesNotContain("type=", conflict.Platform.Trace[conflict.Platform.Trace.Count - 1]);

            // Anything else that fails: INTERNAL, whatever the call was.
            foreach (string failing in new[] { "rows.query by key s|", "metadata.query", "rights.privilege", "hosts.query", "rights.access", "rows.create fieldstate", "rows.query by owner" })
            {
                var world = new TextWorld();
                world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                world.Platform.FailWhen = call => call.StartsWith(failing, StringComparison.Ordinal);
                string state = world.Platform.Fingerprint();
                FakeRequestError error = world.Refused(TextWorld.Caller, world.Commit());
                Assert.True(error.PluginCode == TextErrors.Internal, failing + " ended as " + error.PluginCode);
                Assert.Equal(state, world.Platform.Fingerprint());
            }
        }
    }
}
