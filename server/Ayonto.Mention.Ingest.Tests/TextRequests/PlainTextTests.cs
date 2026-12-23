using System;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Counting and hashing (contract §11). The control computes both in the browser,
    /// the plug-in here; a draft is only adopted when both arrive at the same hash, so
    /// every vector of `testvectors/plain-text-hash.json` runs on this side too.
    /// </summary>
    public sealed class PlainTextTests
    {
        public static IEnumerable<object[]> HashCases()
        {
            foreach (TestJson vector in TestData.HashVectors["cases"].Items)
            {
                yield return new object[] { vector["name"].AsString() };
            }
        }

        [Theory]
        [MemberData(nameof(HashCases))]
        public void hash_vector(string name)
        {
            TestJson vector = null;
            foreach (TestJson candidate in TestData.HashVectors["cases"].Items)
            {
                if (candidate["name"].AsString() == name)
                {
                    vector = candidate;
                }
            }

            Assert.NotNull(vector);
            string text = TextOf(vector);
            string hash = PlainText.Hash(text);
            Assert.Equal(vector["sha256"].AsString(), hash);
            Assert.True(TextKeys.IsHash(hash));
            Assert.True(PlainText.HashFits(hash, text));

            // What is hashed is the normalised text, and hashing that changes nothing more.
            Assert.Equal(hash, PlainText.Hash(vector["normalized"].AsString()));
            Assert.Equal(
                vector["utf8Length"].AsInt(),
                new UTF8Encoding(false, true).GetByteCount(vector["normalized"].AsString()));
        }

        [Fact]
        public void the_file_of_vectors_is_run_completely_with_its_lone_surrogates()
        {
            int cases = 0;
            int withCodeUnits = 0;
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (TestJson vector in TestData.HashVectors["cases"].Items)
            {
                cases++;
                Assert.True(names.Add(vector["name"].AsString()));
                Assert.True(vector.Has("text") != vector.Has("codeUnits"), vector["name"].AsString());
                withCodeUnits += vector.Has("codeUnits") ? 1 : 0;
            }

            int run = 0;
            foreach (object[] ignored in HashCases())
            {
                run++;
            }

            Assert.Equal(cases, run);
            Assert.True(withCodeUnits >= 3, "the vectors with lone surrogates are gone");

            // The vectors the contract itself quotes are the same ones.
            foreach (TestJson quoted in TestData.Contract["plainHash"]["vectors"].Items)
            {
                Assert.Contains(quoted["name"].AsString(), names);
                Assert.Equal(quoted["hash"].AsString(), PlainText.Hash(TextOf(quoted)));
                Assert.Equal(quoted["hash"].AsString(), PlainText.Hash(quoted["normalised"].AsString()));
            }

            Assert.Equal("sha256", TestData.Contract["plainHash"]["algorithm"].AsString());
            Assert.Equal("utf-8", TestData.Contract["plainHash"]["encoding"].AsString());
            Assert.Equal(
                new[] { "line-endings-to-lf", "lone-surrogate-to-replacement-character" },
                TestData.Contract["plainHash"]["normalisation"].Strings());
        }

        [Fact]
        public void the_unicode_form_of_a_text_is_never_changed()
        {
            string composed = "Gr\u00f6\u00dfe";
            string decomposed = "Gro\u0308\u00dfe";
            Assert.NotEqual(PlainText.Hash(composed), PlainText.Hash(decomposed));
            Assert.False(PlainText.HashFits(PlainText.Hash(composed), decomposed));
            Assert.Equal(5, PlainText.Length(composed));
            Assert.Equal(6, PlainText.Length(decomposed));

            // A missing value is the empty text.
            Assert.Equal(PlainText.Hash(string.Empty), PlainText.Hash(null));
            Assert.Equal(0, PlainText.Length(null));
        }

        [Fact]
        public void no_source_of_the_plugin_calls_a_unicode_normalisation()
        {
            Dictionary<string, string> sources = TestData.IngestSources();
            Assert.True(sources.ContainsKey("PlainText.cs"), "the scan does not see the sources");
            Assert.True(sources.ContainsKey("TextRequestPlugin.cs"), "the scan does not see the shell");

            var call = new Regex("\\.\\s*(Normalize\\s*\\(\\s*\\)|IsNormalized\\s*\\()", RegexOptions.CultureInvariant);
            int requestSources = 0;
            foreach (KeyValuePair<string, string> source in sources)
            {
                Assert.False(source.Value.Contains("NormalizationForm"), source.Key + " names a normalisation form");
                Assert.False(call.IsMatch(source.Value), source.Key + " calls a normalisation");

                // In the request plug-in the word itself does not occur: nothing there is
                // named after normalising anything.
                if (IsRequestSource(source))
                {
                    requestSources++;
                    Assert.True(
                        source.Value.IndexOf("normaliz", StringComparison.OrdinalIgnoreCase) < 0
                            && source.Value.IndexOf("normalis", StringComparison.OrdinalIgnoreCase) < 0,
                        source.Key + " speaks of normalising");
                }
            }

            Assert.True(requestSources >= 20, "the scan found only " + requestSources + " sources of the request plug-in");
        }

        [Fact]
        public void the_request_plugin_reads_no_file_no_depth_and_no_single_record()
        {
            var depth = new Regex("\\.\\s*Depth\\b", RegexOptions.CultureInvariant);
            var retrieve = new Regex("\\.\\s*Retrieve\\s*\\(", RegexOptions.CultureInvariant);
            foreach (KeyValuePair<string, string> source in TestData.IngestSources())
            {
                if (!IsRequestSource(source))
                {
                    continue;
                }

                // Constants instead of a file read at run time (the contract is compiled in).
                Assert.False(source.Value.Contains("System.IO"), source.Key + " uses the file system");
                Assert.False(source.Value.Contains("GetManifestResource"), source.Key + " reads a resource");

                // Own writes are never told by the depth of the call (contract §6.4).
                Assert.False(depth.IsMatch(source.Value), source.Key + " reads the depth");

                // Never a single retrieve: it throws where a query answers with nothing (§6.5).
                Assert.False(retrieve.IsMatch(source.Value), source.Key + " retrieves a single record");
            }
        }

        [Theory]
        [InlineData(9995, 999, true)]
        [InlineData(10000, 0, true)]
        [InlineData(10000, 4000, true)]
        [InlineData(10001, 0, false)]
        [InlineData(10001, 4000, false)]
        public void the_length_is_counted_after_line_ends_became_line_feeds(int normalised, int lineEnds, bool allowed)
        {
            // The cases of the plain text core: a text of 10,994 units as Dataverse returns
            // it, with 999 CR LF pairs, is 9,995 long and allowed.
            var lf = new StringBuilder();
            var crlf = new StringBuilder();
            var cr = new StringBuilder();
            for (int index = 0; index < normalised; index++)
            {
                bool lineEnd = index < lineEnds * 2 && index % 2 == 1;
                lf.Append(lineEnd ? "\n" : "x");
                crlf.Append(lineEnd ? "\r\n" : "x");
                cr.Append(lineEnd ? "\r" : "x");
            }

            Assert.Equal(normalised, lf.Length);
            Assert.Equal(normalised + lineEnds, crlf.Length);
            if (normalised == 9995)
            {
                Assert.Equal(10994, crlf.Length);
            }

            Assert.Equal(normalised, PlainText.Length(lf.ToString()));
            Assert.Equal(normalised, PlainText.Length(crlf.ToString()));
            Assert.Equal(normalised, PlainText.Length(cr.ToString()));
            Assert.Equal(allowed, PlainText.WithinLimit(lf.ToString()));
            Assert.Equal(allowed, PlainText.WithinLimit(crlf.ToString()));
            Assert.Equal(allowed, PlainText.WithinLimit(cr.ToString()));
            Assert.Equal(PlainText.Hash(lf.ToString()), PlainText.Hash(crlf.ToString()));
            Assert.Equal(PlainText.Hash(lf.ToString()), PlainText.Hash(cr.ToString()));

            // The rule of the order: replace CR LF and a single CR by LF, then count.
            Assert.Equal(
                crlf.ToString().Replace("\r\n", "\n").Replace("\r", "\n").Length,
                PlainText.Length(crlf.ToString()));
        }

        [Fact]
        public void a_lone_carriage_return_next_to_a_pair_is_a_line_end_of_its_own()
        {
            Assert.Equal(7, PlainText.Length("a\r\r\nb\n\rc"));
            Assert.Equal(2, PlainText.Length("\r\r"));
            Assert.Equal(1, PlainText.Length("\r\n"));
            Assert.Equal(2, PlainText.Length("\n\r"));
            Assert.Equal(1, PlainText.Length("\r"));

            // Counted are UTF-16 units: a character outside the basic plane is two.
            Assert.Equal(2, PlainText.Length("\ud83d\ude00"));
            Assert.Equal("utf16CodeUnits", TestData.Contract["plainText"]["lengthCounted"]["unit"].AsString());
            Assert.Equal(new[] { "line-endings-to-lf" }, TestData.Contract["plainText"]["lengthCounted"]["after"].Strings());
        }

        private static bool IsRequestSource(KeyValuePair<string, string> source)
        {
            return source.Key == "TextRequestPlugin.cs"
                || source.Value.Contains("namespace Ayonto.Mention.Ingest.TextRequests");
        }

        private static string TextOf(TestJson vector)
        {
            if (vector.Has("text"))
            {
                return vector["text"].AsString();
            }

            var text = new StringBuilder();
            foreach (TestJson unit in vector["codeUnits"].Items)
            {
                text.Append((char)unit.AsInt());
            }

            return text.ToString();
        }
    }
}
