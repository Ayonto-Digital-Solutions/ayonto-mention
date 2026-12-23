using System.Text;
using Ayonto.Mention.Ingest.Json;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The one question the guard asks of settings before it reads them (contract §6.4):
    /// is this text a JSON object at all. An object the reader of the plug-in refuses is
    /// still one, and is rejected with `SETTINGS_INVALID` and not as a violation of the
    /// protocol.
    /// </summary>
    public sealed class TextJsonObjectSyntaxTests
    {
        private static string Nested(int depth, string open, string close)
        {
            var text = new StringBuilder();
            for (int index = 0; index < depth; index++)
            {
                text.Append(open);
            }

            for (int index = 0; index < depth; index++)
            {
                text.Append(close);
            }

            return text.ToString();
        }

        [Theory]
        [InlineData("{}")]
        [InlineData(" \t\r\n{ } \n")]
        [InlineData("{\"a\":1}")]
        [InlineData("{\"a\":-0.5e+10,\"b\":0,\"c\":12E-3,\"d\":-7}")]
        [InlineData("{\"a\":true,\"b\":false,\"c\":null}")]
        [InlineData("{\"a\":\"x\\\"y\\\\z\\/\\b\\f\\n\\r\\t\\u00e4\"}")]
        [InlineData("{\"a\":[],\"b\":[1,[2,[3]],{}],\"c\":{\"d\":{}}}")]
        [InlineData("{ \"a\" : [ 1 , 2 ] , \"b\" : { \"c\" : \"d\" } }")]
        [InlineData("{\"\":1}")]
        [InlineData("{\"a\":1,\"a\":2}")]
        [InlineData("{\"a\":{\"b\":1,\"b\":2}}")]
        public void an_object_by_the_grammar_is_one(string text)
        {
            Assert.True(JsonObjectSyntax.Holds(text), text);
        }

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("   ")]
        [InlineData("[]")]
        [InlineData("[{}]")]
        [InlineData("\"text\"")]
        [InlineData("1")]
        [InlineData("true")]
        [InlineData("null")]
        [InlineData("{")]
        [InlineData("}")]
        [InlineData("{garbage")]
        [InlineData("{garbage}")]
        [InlineData("{\"a\"}")]
        [InlineData("{\"a\":}")]
        [InlineData("{\"a\":1,}")]
        [InlineData("{,\"a\":1}")]
        [InlineData("{\"a\":1 \"b\":2}")]
        [InlineData("{\"a\":1}}")]
        [InlineData("{\"a\":1}{}")]
        [InlineData("{\"a\":1} x")]
        [InlineData("{\"a\":[1,]}")]
        [InlineData("{\"a\":[1 2]}")]
        [InlineData("{\"a\":[1}")]
        [InlineData("{\"a\":[1}]")]
        [InlineData("{\"a\":{\"b\":[1}}]")]
        [InlineData("{\"a\":{]}")]
        [InlineData("{\"a\":[}")]
        [InlineData("{a:1}")]
        [InlineData("{'a':1}")]
        [InlineData("{\"a\":'x'}")]
        [InlineData("{\"a\":01}")]
        [InlineData("{\"a\":+1}")]
        [InlineData("{\"a\":1.}")]
        [InlineData("{\"a\":.5}")]
        [InlineData("{\"a\":1e}")]
        [InlineData("{\"a\":-}")]
        [InlineData("{\"a\":tru}")]
        [InlineData("{\"a\":True}")]
        [InlineData("{\"a\":nul}")]
        [InlineData("{\"a\":\"x}")]
        [InlineData("{\"a\":\"x\\q\"}")]
        [InlineData("{\"a\":\"x\\u12g4\"}")]
        [InlineData("{\"a\":\"x\\u12\"}")]
        [InlineData("{\"a\":\"line\nbreak\"}")]
        [InlineData("{\"a\":\"tab\there\"}")]
        [InlineData("{\"a\":1}\u00a0")]
        [InlineData("\ufeff{}")]
        public void everything_else_is_none(string text)
        {
            Assert.False(JsonObjectSyntax.Holds(text), text ?? "null");
        }

        [Fact]
        public void the_depth_of_a_text_is_no_risk_and_no_reason()
        {
            // Deeper than the reader follows, and still an object by the grammar.
            string deep = "{\"a\":" + Nested(40, "[", "]") + "}";
            JsonValue value;
            string problem;
            Assert.False(JsonReader.TryRead(deep, out value, out problem));
            Assert.True(JsonObjectSyntax.Holds(deep));

            // Very deep: the check keeps its own list of open brackets and does not recurse.
            Assert.True(JsonObjectSyntax.Holds("{\"a\":" + Nested(200000, "[", "]") + "}"));
            Assert.True(JsonObjectSyntax.Holds(Nested(100000, "{\"a\":", "}").Replace("{\"a\":}", "{\"a\":1}")));
            Assert.False(JsonObjectSyntax.Holds("{\"a\":" + Nested(200000, "[", string.Empty) + "}"));
            Assert.False(JsonObjectSyntax.Holds("{\"a\":" + new string('[', 1000) + new string('}', 1000) + "}"));
        }

        [Fact]
        public void whatever_the_reader_accepts_as_an_object_the_grammar_accepts_too()
        {
            // The guard asks the grammar only after the reader has refused. The other way
            // round the two must agree, or the order of the two questions would matter.
            foreach (string text in new[]
            {
                "{}",
                "{\"enabled\":true}",
                "{\"enabled\":true,\"mentions\":{\"graceSeconds\":30}}",
                "{\"templates\":[{\"id\":\"a\",\"name\":\"b\",\"markdown\":\"c\\nd\"}]}",
                "{\"a\":[1,2.5,-3e2,\"x\",null,true,false,{\"b\":[]}]}",
                " { \"a\" : 1 } ",
            })
            {
                JsonValue value;
                string problem;
                Assert.True(JsonReader.TryRead(text, out value, out problem), text);
                Assert.Equal(JsonKind.Object, value.Kind);
                Assert.True(JsonObjectSyntax.Holds(text), text);
            }
        }
    }
}
