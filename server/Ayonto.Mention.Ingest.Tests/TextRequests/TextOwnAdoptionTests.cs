using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// What the control reads off a `field.read` after its own request (contract §6.1,
    /// "Nach dem erneuten Lesen"): the version, who adopted it, the number of the own
    /// draft, and the Markdown, compared character for character. The plug-in therefore
    /// names editor and draft number in every case that names a version with its
    /// Markdown, and neither stores nor delivers the Markdown changed.
    /// </summary>
    public sealed class TextOwnAdoptionTests
    {
        private const int BaseVersion = 5;
        private const int Sequence = 3;

        /// <summary>Markdown that a careless store or a careless answer would change.</summary>
        public static IEnumerable<object[]> MarkdownNobodyMayTouch()
        {
            yield return new object[] { "line ends of three kinds", "erste\r\nzweite\rdritte\nvierte\r\n" };
            yield return new object[] { "blanks and a tab at the ends", "  **Hallo** Welt \t" };
            yield return new object[] { "one letter composed and decomposed", "Caf\u00e9 und Cafe\u0301" };
            yield return new object[] { "characters outside the base plane", "\ud83d\ude00 und \ud83d\udc68\u200d\ud83d\udc69" };
            yield return new object[] { "marks nobody sees", "\ufeffA\u00a0B\u200bC\u00adD" };
            yield return new object[] { "what another format would escape", "<b>&amp;</b> \\\" {\"a\":1} %20 + \\u0041" };
        }

        [Theory]
        [MemberData(nameof(MarkdownNobodyMayTouch))]
        public void the_own_adoption_shows_in_version_editor_and_markdown_character_for_character(string what, string markdown)
        {
            OwnAdoption(what, markdown);
        }

        [Theory]
        [MemberData(nameof(MarkdownNobodyMayTouch))]
        public void binding_and_catching_up_carry_the_markdown_as_it_was_saved(string what, string markdown)
        {
            BindingAndCatchingUp(what, markdown);
        }

        [Fact]
        public void white_space_alone_and_half_a_character_are_markdown_like_any_other()
        {
            // Not in the list above, because a test is named after its text and half a
            // character is no text a name could carry.
            var texts = new[]
            {
                new KeyValuePair<string, string>("a blank", " "),
                new KeyValuePair<string, string>("white space alone", " \n\t\r\n"),
                new KeyValuePair<string, string>("the first half of a character", "a\ud83dz"),
                new KeyValuePair<string, string>("the second half of a character at the end", "x\udc00"),
            };
            foreach (KeyValuePair<string, string> text in texts)
            {
                OwnAdoption(text.Key, text.Value);
                BindingAndCatchingUp(text.Key, text.Value);
            }

            // A version of blanks is a version: when the text of the field has become
            // another, it is stale and delivered, not gone.
            var world = new TextWorld();
            world.FieldState(" \n", "ein anderer Text", BaseVersion);
            TextAnswer stale = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            stale.AssertDone();
            Assert.Equal("stale", stale.Result["state"].AsString());
            Assert.Equal(BaseVersion, stale.Result["version"].AsInt());
            AssertSame("a version of blanks", " \n", (string)stale.Row[TextColumns.Markdown]);
        }

        [Fact]
        public void an_empty_markdown_is_the_one_text_that_is_stored_as_no_value()
        {
            // A text column holds a text or nothing; the empty text is nothing. Every
            // other text, also one of blanks, stays what it is (the test above). Such a
            // version has no formatting. It names nobody either, so a read answers with
            // `none` and not with an empty text for a field that is not empty.
            var world = new TextWorld();
            world.FieldState("alt", TextWorld.Plain, BaseVersion);
            world.Send(TextWorld.Caller, world.SaveDraft(string.Empty, TextWorld.Plain, Sequence, BaseVersion)).AssertDone();
            Assert.False(world.DraftRow(TextWorld.Caller).Values.Has(TextColumns.Markdown));

            world.Send(TextWorld.Caller, world.Commit(BaseVersion, Sequence)).AssertDone();
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.Markdown));

            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            read.AssertDone();
            Assert.Equal("none", read.Result["state"].AsString());
            Assert.Equal(BaseVersion + 1, read.Result["version"].AsInt());
            Assert.False(read.Result.Has("actorUserId"));
            Assert.Null(read.Row[TextColumns.Markdown]);
        }

        [Theory]
        [InlineData("", "current")]
        [InlineData("alter Text", "none")]
        public void beside_an_empty_text_a_version_without_formatting_is_current_only_if_it_is_empty(string plain, string state)
        {
            // It names nobody, so the read has nothing to take away and writes nothing.
            var world = new TextWorld();
            string before = world.FieldState(null, plain, BaseVersion).Version;
            world.SaveHost(string.Empty, TextWorld.Other, world.Now);

            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            read.AssertDone();
            Assert.Equal(state, read.Result["state"].AsString());
            Assert.Equal(BaseVersion, read.Result["version"].AsInt());
            Assert.Equal(before, world.FieldStateRow().Version);
        }

        [Fact]
        public void a_draft_of_the_reader_that_is_expired_or_not_the_plug_ins_is_no_draft_of_his()
        {
            // `draftSequence` is the number of the reader's own draft that is not
            // expired. The control takes a number for "my draft is still there".
            Func<DateTime, Guid?, bool, int> sequenceShown = (expiresOn, owner, withVersion) =>
            {
                var world = new TextWorld();
                if (withVersion)
                {
                    world.FieldState("Fassung", TextWorld.Plain, BaseVersion);
                }

                world.Draft(
                    TextWorld.Caller,
                    "Entwurf",
                    "anderer Text",
                    Sequence,
                    BaseVersion,
                    savedOn: world.Now.AddHours(-23),
                    expiresOn: expiresOn,
                    owner: owner);
                string rows = world.ServiceRows();
                TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
                read.AssertDone();
                Assert.Equal(withVersion ? "current" : "none", read.Result["state"].AsString());

                // Reading tells of the draft and leaves it as it is.
                Assert.Equal(rows, world.ServiceRows());
                return read.Result["draftSequence"].AsInt();
            };

            foreach (bool withVersion in new[] { true, false })
            {
                DateTime now = new TextWorld().Now;
                Assert.Equal(Sequence, sequenceShown(now.AddSeconds(1), null, withVersion));

                // The limit itself counts as expired.
                Assert.Equal(0, sequenceShown(now, null, withVersion));
                Assert.Equal(0, sequenceShown(now.AddHours(-1), null, withVersion));

                // A row under the key of the draft that SYSTEM did not create.
                Assert.Equal(0, sequenceShown(now.AddHours(1), TextWorld.Caller, withVersion));
            }
        }

        private static void OwnAdoption(string what, string markdown)
        {
            var world = new TextWorld();
            world.FieldState("alt", TextWorld.Plain, BaseVersion);

            // The session saves its draft n on version B. Stored is what was sent.
            world.Send(TextWorld.Caller, world.SaveDraft(markdown, TextWorld.Plain, Sequence, BaseVersion)).AssertDone();
            AssertSame(what, markdown, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // Not adopted yet: the version is B, the editor somebody else, and the own
            // draft shows with its number. Reading leaves every row as it is.
            string rows = world.ServiceRows();
            TextAnswer pending = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            pending.AssertDone();
            Assert.Equal(rows, world.ServiceRows());
            Assert.Equal("current", pending.Result["state"].AsString());
            Assert.Equal(BaseVersion, pending.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Other), pending.Result["actorUserId"].AsString());
            Assert.Equal(Sequence, pending.Result["draftSequence"].AsInt());

            world.Send(TextWorld.Caller, world.Commit(BaseVersion, Sequence)).AssertDone();
            AssertSame(what, markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));

            // Adopted: a version above B, the user as its editor, the Markdown of the
            // session, and no own draft any more.
            TextAnswer adopted = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            adopted.AssertDone();
            Assert.Equal("current", adopted.Result["state"].AsString());
            Assert.Equal(BaseVersion + 1, adopted.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Caller), adopted.Result["actorUserId"].AsString());
            Assert.Equal(0, adopted.Result["draftSequence"].AsInt());
            AssertSame(what, markdown, (string)adopted.Row[TextColumns.Markdown]);

            // Somebody else reads the same version and sees whose it is.
            world.GrantHost(TextWorld.Other, true, true, false);
            TextAnswer foreign = world.Send(TextWorld.Other, world.RecordRequest(RequestKinds.FieldRead));
            foreign.AssertDone();
            Assert.Equal(BaseVersion + 1, foreign.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Caller), foreign.Result["actorUserId"].AsString());
            Assert.Equal(0, foreign.Result["draftSequence"].AsInt());
            AssertSame(what, markdown, (string)foreign.Row[TextColumns.Markdown]);
        }

        private static void BindingAndCatchingUp(string what, string markdown)
        {
            // A draft saved over an older one.
            var over = new TextWorld();
            over.Draft(TextWorld.Caller, "alt", TextWorld.Plain, sequence: 1);
            over.Send(TextWorld.Caller, over.SaveDraft(markdown, TextWorld.Plain, 2)).AssertDone();
            AssertSame(what, markdown, over.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // `draft.bind` that adopts: from the draft of the unsaved record into the version.
            var adopting = new TextWorld();
            adopting.Send(TextWorld.Caller, adopting.SaveUnboundDraft(markdown, TextWorld.Plain)).AssertDone();
            AssertSame(what, markdown, adopting.UnboundDraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
            adopting.Send(TextWorld.Caller, adopting.Bind()).AssertDone();
            AssertSame(what, markdown, adopting.FieldStateRow().Values.Text(TextColumns.Markdown));
            TextAnswer bound = adopting.Send(TextWorld.Caller, adopting.RecordRequest(RequestKinds.FieldRead));
            bound.AssertDone();
            Assert.Equal(1, bound.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Caller), bound.Result["actorUserId"].AsString());
            AssertSame(what, markdown, (string)bound.Row[TextColumns.Markdown]);

            // `draft.bind` that only binds, because the saved text is another: the draft
            // at the record holds what the draft of the unsaved record held.
            var binding = new TextWorld();
            binding.Send(TextWorld.Caller, binding.SaveUnboundDraft(markdown, "anderer Text")).AssertDone();
            binding.Send(TextWorld.Caller, binding.Bind()).AssertDone();
            Assert.Null(binding.FieldStateRow());
            Assert.Null(binding.UnboundDraftRow(TextWorld.Caller));
            AssertSame(what, markdown, binding.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // The same over a draft the user already had at the record.
            var replacing = new TextWorld();
            replacing.Draft(TextWorld.Caller, "alt", "noch ein Text", sequence: 9);
            replacing.Send(TextWorld.Caller, replacing.SaveUnboundDraft(markdown, "anderer Text")).AssertDone();
            replacing.Send(TextWorld.Caller, replacing.Bind()).AssertDone();
            Assert.Null(replacing.UnboundDraftRow(TextWorld.Caller));
            AssertSame(what, markdown, replacing.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // The draft of the creator for the record that was not saved yet, bound and
            // adopted by somebody else's reading.
            var creator = new TextWorld();
            creator.GrantHost(TextWorld.Caller, true, false, true);
            creator.GrantHost(TextWorld.Other, true, false, false);
            creator.Record.CreatedBy = TextWorld.Caller;
            creator.Record.CreatedOn = creator.Now.AddMinutes(-30);
            creator.SaveHost(TextWorld.Plain, TextWorld.Admin, creator.Now.AddMinutes(-29));
            creator.UnboundDraft(
                TextWorld.Caller,
                markdown,
                TextWorld.Plain,
                savedOn: creator.Record.CreatedOn,
                expiresOn: creator.Now.AddHours(1));
            TextAnswer first = creator.Send(TextWorld.Other, creator.RecordRequest(RequestKinds.FieldRead));
            first.AssertDone();
            Assert.Equal("current", first.Result["state"].AsString());
            Assert.Equal(1, first.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Caller), first.Result["actorUserId"].AsString());
            Assert.Null(creator.UnboundDraftRow(TextWorld.Caller));
            AssertSame(what, markdown, creator.FieldStateRow().Values.Text(TextColumns.Markdown));
            AssertSame(what, markdown, (string)first.Row[TextColumns.Markdown]);

            // The adoption a reader triggers late: the form saved, the control never got
            // to `draft.commit`.
            var late = new TextWorld();
            late.GrantHost(TextWorld.Other, true, false, false);
            late.FieldState("alt", "alter Text", 2);
            late.SaveHost(TextWorld.Plain, TextWorld.Caller, late.Now.AddMinutes(-20));
            late.Draft(
                TextWorld.Caller,
                markdown,
                TextWorld.Plain,
                baseVersion: 2,
                savedOn: late.Now.AddMinutes(-21),
                expiresOn: late.Now.AddHours(2));
            TextAnswer read = late.Send(TextWorld.Other, late.RecordRequest(RequestKinds.FieldRead));
            read.AssertDone();
            Assert.Equal("current", read.Result["state"].AsString());
            Assert.Equal(3, read.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(TextWorld.Caller), read.Result["actorUserId"].AsString());
            Assert.Equal(0, read.Result["draftSequence"].AsInt());
            AssertSame(what, markdown, late.FieldStateRow().Values.Text(TextColumns.Markdown));
            AssertSame(what, markdown, (string)read.Row[TextColumns.Markdown]);
        }

        [Fact]
        public void every_case_that_names_a_version_with_its_markdown_names_editor_and_draft_number()
        {
            // The cases of the contract that deliver the Markdown are the ones the
            // control compares: each of them names version, editor and draft number.
            RequestKindSpec kind = Contract.RequestKind(RequestKinds.FieldRead);
            int withMarkdown = 0;
            foreach (TestJson resultCase in KindInFile(kind.Name)["resultCases"].Items)
            {
                List<string> fields = resultCase["fields"].Strings();
                if (resultCase["outputColumns"].Strings().Contains(TextColumns.Markdown))
                {
                    withMarkdown++;
                    Assert.Contains("version", fields);
                    Assert.Contains("actorUserId", fields);
                    Assert.Contains("draftSequence", fields);
                }
                else
                {
                    Assert.DoesNotContain("actorUserId", fields);
                }
            }

            Assert.Equal(2, withMarkdown);

            // `current`: a version that fits the text.
            var current = new TextWorld();
            current.FieldState(TextWorld.Markdown, TextWorld.Plain, BaseVersion, TextWorld.Admin);
            current.Draft(TextWorld.Caller, "*eigener*", TextWorld.Plain, Sequence, BaseVersion);
            AssertCase(current, "current", false, TextWorld.Admin, Sequence, TextWorld.Markdown);

            // `stale` with the Markdown: the text was changed outside, and the reader may write.
            var stale = new TextWorld();
            stale.FieldState(TextWorld.Markdown, "alter Text", BaseVersion, TextWorld.Admin);
            AssertCase(stale, "stale", false, TextWorld.Admin, 0, TextWorld.Markdown);
            stale.Draft(TextWorld.Caller, "*eigener*", "alter Text", Sequence, BaseVersion);
            AssertCase(stale, "stale", false, TextWorld.Admin, Sequence, TextWorld.Markdown);

            // Who may only read gets a stale version withheld, and with it everything
            // that tells of it.
            var withheld = new TextWorld();
            withheld.GrantHost(TextWorld.Other, true, false, false);
            withheld.FieldState(TextWorld.Markdown, "alter Text", BaseVersion, TextWorld.Admin);
            TextAnswer answer = withheld.Send(TextWorld.Other, withheld.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.True(answer.Result["withheld"].AsBool());
            Assert.False(answer.Result.Has("version"));
            Assert.False(answer.Result.Has("actorUserId"));
            Assert.False(answer.Result.Has("draftSequence"));
            Assert.Null(answer.Row[TextColumns.Markdown]);
        }

        private static void AssertCase(TextWorld world, string state, bool withheld, Guid editor, int draftSequence, string markdown)
        {
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.Equal(state, answer.Result["state"].AsString());
            Assert.Equal(withheld, answer.Result["withheld"].AsBool());
            Assert.Equal(BaseVersion, answer.Result["version"].AsInt());
            Assert.Equal(TextWorld.Id(editor), answer.Result["actorUserId"].AsString());
            Assert.Equal(draftSequence, answer.Result["draftSequence"].AsInt());
            AssertSame(state, markdown, (string)answer.Row[TextColumns.Markdown]);
        }

        /// <summary>The same characters in the same order, with no rule of a language or of Unicode in between.</summary>
        private static void AssertSame(string what, string expected, string actual)
        {
            Assert.True(actual != null, what + ": there is no Markdown");
            Assert.True(
                string.Equals(expected, actual, StringComparison.Ordinal) && expected.Length == actual.Length,
                what + ": the Markdown is not the one that was sent");
        }

        private static TestJson KindInFile(string name)
        {
            foreach (TestJson kind in TestData.Contract["requestKinds"].Items)
            {
                if (kind["name"].AsString() == name)
                {
                    return kind;
                }
            }

            throw new InvalidOperationException("no request kind " + name);
        }
    }
}
