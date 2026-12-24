using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The texts, links and the HTML of a message against the cases of
    /// `testvectors/mention-delivery.json` (contract §10.3).
    /// </summary>
    public sealed class DeliveryTextsTests
    {
        public static IEnumerable<object[]> CasesOf(string rule)
        {
            return TestData.DeliveryCases["cases"].Items
                .Where(item => item["rule"].AsString() == rule)
                .Select(item => new object[] { item["name"].AsString() });
        }

        [Theory]
        [MemberData(nameof(CasesOf), "texts")]
        public void a_text_goes_out_as_the_case_says(string name)
        {
            TestJson given = Case("texts", name);
            string channel = given["channel"].AsString();
            int? language = Number(given["languageId"]);
            Func<int?> baseLanguage = () => Number(given["baseLanguageId"]);
            string table = DeliveryTexts.Label(Labels(given["table"]), language, baseLanguage, given["table"]["logicalName"].AsString());
            string record = given["record"].IsNull ? null : given["record"].AsString();
            var names = new DeliveryNames
            {
                Actor = given["actor"].AsString(),
                Record = given["mayRead"].AsBool() && !string.IsNullOrEmpty(record) ? record : table,
                Table = table,
                Field = DeliveryTexts.Label(Labels(given["field"]), language, baseLanguage, given["field"]["logicalName"].AsString()),
            };

            string prefix = "mentions." + channel + ".";
            IReadOnlyList<KeyValuePair<string, string>> texts = DeliveryTexts.Of(
                channel,
                path => given["settings"][path.Substring(prefix.Length)].AsString(),
                DeliveryTexts.IsGerman(language),
                names);

            Assert.Equal(
                given["expected"].Members.Select(text => text.Key + "=" + text.Value.AsString()),
                texts.Select(text => text.Key + "=" + text.Value));
        }

        [Theory]
        [MemberData(nameof(CasesOf), "links")]
        public void a_link_leads_where_the_case_says(string name)
        {
            TestJson given = Case("links", name);
            string appId = given["appId"].AsString();
            string table = given["table"].AsString();
            string recordId = given["recordId"].AsString();
            Assert.Equal(given["expected"]["inApp"].AsString(), DeliveryLinks.InApp(appId, table, recordId));
            Assert.Equal(
                given["expected"]["absolute"].AsString(),
                DeliveryLinks.Absolute(given["webApplication"].AsString(), appId, table, recordId));
        }

        [Theory]
        [MemberData(nameof(CasesOf), "html")]
        public void an_e_mail_holds_text_and_one_link(string name)
        {
            TestJson given = Case("html", name);
            Assert.Equal(
                given["expected"]["html"].AsString(),
                DeliveryLinks.Html(given["body"].AsString(), given["linkText"].AsString(), given["link"].AsString()));
        }

        [Fact]
        public void every_case_of_the_file_belongs_to_a_rule_some_test_runs()
        {
            var counts = TestData.DeliveryCases["cases"].Items
                .GroupBy(item => item["rule"].AsString())
                .ToDictionary(group => group.Key, group => group.Count());
            Assert.Equal(new[] { "html", "links", "runs", "texts" }, counts.Keys.OrderBy(key => key, StringComparer.Ordinal));
            Assert.All(counts.Values, count => Assert.True(count >= 5));
        }

        [Fact]
        public void what_was_put_into_a_text_is_not_read_again()
        {
            // The part of the HTML that stands for the caption of the link is a word a
            // person can write, and so is the part of a link that stands for a table.
            Assert.Equal(
                "<p>{linkText} {link} {body}</p><p><a href=\"https://org.example.com/?a=1&amp;b=2\">{body} {link}</a></p>",
                DeliveryLinks.Html("{linkText} {link} {body}", "{body} {link}", "https://org.example.com/?a=1&b=2"));
        }

        [Fact]
        public void no_setting_breaks_out_of_a_link()
        {
            // The id of the app is the one part of a link somebody types.
            string link = DeliveryLinks.Absolute("https://org.example.com/", "\"><script>&x={table}", "account", TextWorld.RecordId);
            Assert.Equal(
                "https://org.example.com/main.aspx?appid=%22%3E%3Cscript%3E%26x%3D%7Btable%7D&pagetype=entityrecord&etn=account&id="
                    + TextWorld.RecordId,
                link);
            Assert.DoesNotContain("<script", DeliveryLinks.Html("a", "b", link), StringComparison.Ordinal);
            Assert.DoesNotContain("\"><script", DeliveryLinks.Html("a", "b", "\"><script>"), StringComparison.Ordinal);
        }

        [Fact]
        public void an_environment_without_an_address_gives_no_link()
        {
            foreach (string nowhere in new[] { null, string.Empty })
            {
                Assert.Throws<InvalidOperationException>(
                    () => DeliveryLinks.Absolute(nowhere, string.Empty, "account", TextWorld.RecordId));
            }
        }

        [Theory]
        [InlineData("{{{actor}}}", "{Dana}")]
        [InlineData("{{{{actor}}}}", "{{Dana}}")]
        [InlineData("{{actor}", "{{actor}")]
        [InlineData("{{", "{{")]
        [InlineData("{{actor}}{{actor}}", "DanaDana")]
        [InlineData("{{ actor }}{{Actor}}", "{{ actor }}{{Actor}}")]
        public void only_the_exact_placeholder_counts(string template, string expected)
        {
            var names = new DeliveryNames { Actor = "Dana", Record = "R", Table = "T", Field = "F" };
            string title = DeliveryTexts.Of(DeliverySpecs.InApp, path => template, false, names)[0].Value;
            Assert.Equal(expected, title);
        }

        [Fact]
        public void a_name_in_another_form_of_the_language_counts_as_the_language()
        {
            var labels = new Dictionary<int, string> { { 3079, "Oesterreich" }, { 2055, "Schweiz" }, { 1033, "Account" } };
            Func<int?> notAsked = () => throw new InvalidOperationException("asked without need");
            Assert.Equal("Schweiz", DeliveryTexts.Label(labels, 1031, notAsked, "account"));
            Assert.Equal("Oesterreich", DeliveryTexts.Label(labels, 3079, notAsked, "account"));

            // The language of the text is what counts: somebody who reads French gets English.
            labels.Add(1036, "Compte");
            Assert.Equal("Account", DeliveryTexts.Label(labels, 1036, notAsked, "account"));

            // Without a name in the language of the text the base language counts, and an
            // empty name is none.
            var others = new Dictionary<int, string> { { 1031, string.Empty }, { 1036, "Compte" } };
            Assert.Equal("Compte", DeliveryTexts.Label(others, 1031, () => 1036, "account"));
            Assert.Equal("account", DeliveryTexts.Label(others, 1031, () => 1031, "account"));
            Assert.Equal("account", DeliveryTexts.Label(others, 1031, () => null, "account"));
            Assert.Equal("account", DeliveryTexts.Label(null, 1031, () => 1036, "account"));
        }

        private static TestJson Case(string rule, string name)
        {
            return TestData.DeliveryCases["cases"].Items.Single(item => item["rule"].AsString() == rule && item["name"].AsString() == name);
        }

        internal static int? Number(TestJson value)
        {
            return value.IsNull ? (int?)null : value.AsInt();
        }

        internal static Dictionary<int, string> Labels(TestJson named)
        {
            return named["labels"].Members.ToDictionary(
                label => int.Parse(label.Key, CultureInfo.InvariantCulture),
                label => label.Value.AsString());
        }
    }
}
