using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Building block `U` (contract §6.5) as it is read from the metadata. The adapter
    /// copies the platform's words into <see cref="HostColumnFacts"/> and decides nothing;
    /// what the words mean is decided in <see cref="HostColumn.From"/>, and here.
    /// </summary>
    public sealed class TextHostColumnTests
    {
        /// <summary>A standard table with the four system columns and a plain multi-line text column.</summary>
        private static HostColumnFacts Facts()
        {
            return new HostColumnFacts
            {
                Table = "account",
                Column = "description",
                TableType = "Standard",
                HasDataProvider = false,
                Ownership = "UserOwned",
                PrimaryIdColumn = "accountid",
                ColumnsFound = new List<string> { "description", "createdby", "createdon", "modifiedby", "modifiedon" },
                ColumnType = "Memo",
                ColumnOf = null,
                ValidForRead = true,
                Format = "Text",
                FormatName = "Text",
                Secured = false,
                ReadPrivilege = "prvReadAccount",
                WritePrivilege = "prvWriteAccount",
                CreatePrivilege = "prvCreateAccount",
            };
        }

        [Fact]
        public void a_standard_table_with_a_plain_text_column_is_supported_and_keeps_its_names()
        {
            HostColumn column = HostColumn.From(Facts());
            Assert.True(column.Supported);
            Assert.Equal("account", column.Table);
            Assert.Equal("description", column.Column);
            Assert.Equal("accountid", column.PrimaryIdColumn);
            Assert.Equal(HostTableKind.Standard, column.TableKind);
            Assert.Equal(HostColumnKind.MultiLineText, column.ColumnKind);
            Assert.True(column.HasAuditColumns);
            Assert.False(column.OrganizationOwned);
            Assert.False(column.RichText);
            Assert.False(column.Secured);
            Assert.Equal("prvReadAccount", column.ReadPrivilege);
            Assert.Equal("prvWriteAccount", column.WritePrivilege);
            Assert.Equal("prvCreateAccount", column.CreatePrivilege);
        }

        [Theory]
        [InlineData("Standard", false, HostTableKind.Standard, true)]
        [InlineData("Activity", false, HostTableKind.Standard, true)]
        [InlineData("Virtual", false, HostTableKind.Virtual, false)]
        [InlineData("Elastic", false, HostTableKind.Elastic, false)]
        [InlineData("Standard", true, HostTableKind.Virtual, false)]
        [InlineData("Elastic", true, HostTableKind.Virtual, false)]
        [InlineData("standard", false, HostTableKind.Other, false)]
        [InlineData("Something", false, HostTableKind.Other, false)]
        [InlineData("", false, HostTableKind.Other, false)]
        [InlineData(null, false, HostTableKind.Other, false)]
        public void only_a_table_that_says_it_is_a_standard_or_an_activity_table_counts_as_one(
            string tableType,
            bool dataProvider,
            HostTableKind kind,
            bool supported)
        {
            HostColumnFacts facts = Facts();
            facts.TableType = tableType;
            facts.HasDataProvider = dataProvider;
            HostColumn column = HostColumn.From(facts);
            Assert.Equal(kind, column.TableKind);
            Assert.Equal(supported, column.Supported);
        }

        [Theory]
        [InlineData("String", HostColumnKind.SingleLineText, true)]
        [InlineData("Memo", HostColumnKind.MultiLineText, true)]
        [InlineData("memo", HostColumnKind.Other, false)]
        [InlineData("Integer", HostColumnKind.Other, false)]
        [InlineData("Lookup", HostColumnKind.Other, false)]
        [InlineData("EntityName", HostColumnKind.Other, false)]
        [InlineData("", HostColumnKind.Other, false)]
        [InlineData(null, HostColumnKind.Other, false)]
        public void only_a_single_line_or_a_multi_line_text_column_is_a_text_column(
            string type,
            HostColumnKind kind,
            bool supported)
        {
            HostColumnFacts facts = Facts();
            facts.ColumnType = type;
            HostColumn column = HostColumn.From(facts);
            Assert.Equal(kind, column.ColumnKind);
            Assert.Equal(supported, column.Supported);
        }

        [Fact]
        public void a_name_that_belongs_to_another_column_and_a_column_nobody_reads_are_no_text_columns()
        {
            // The name of a lookup or of a choice is a text in the metadata, and no column
            // anybody writes.
            HostColumnFacts nameOfLookup = Facts();
            nameOfLookup.ColumnType = "String";
            nameOfLookup.ColumnOf = "primarycontactid";
            Assert.Equal(HostColumnKind.Other, HostColumn.From(nameOfLookup).ColumnKind);
            Assert.False(HostColumn.From(nameOfLookup).Supported);

            // A column counts as readable only if the metadata say so.
            foreach (bool? validForRead in new bool?[] { false, null })
            {
                HostColumnFacts unread = Facts();
                unread.ValidForRead = validForRead;
                Assert.Equal(HostColumnKind.Other, HostColumn.From(unread).ColumnKind);
                Assert.False(HostColumn.From(unread).Supported);
            }
        }

        [Theory]
        [InlineData("Text", "Text", false)]
        [InlineData(null, null, false)]
        [InlineData("TextArea", "TextArea", false)]
        [InlineData("RichText", "Text", true)]
        [InlineData("Text", "RichText", true)]
        [InlineData(null, "RichText", true)]
        [InlineData("RichText", null, true)]
        [InlineData("richtext", null, true)]
        [InlineData(null, "RICHTEXT", true)]
        public void rich_text_shows_in_the_format_or_in_the_name_of_the_format(string format, string formatName, bool rich)
        {
            HostColumnFacts facts = Facts();
            facts.Format = format;
            facts.FormatName = formatName;
            HostColumn column = HostColumn.From(facts);
            Assert.Equal(rich, column.RichText);
            Assert.Equal(!rich, column.Supported);
        }

        [Fact]
        public void a_column_is_free_of_column_security_only_if_the_metadata_say_so()
        {
            var expected = new Dictionary<string, bool> { { "false", false }, { "true", true }, { "unknown", true } };
            foreach (KeyValuePair<string, bool> pair in expected)
            {
                HostColumnFacts facts = Facts();
                facts.Secured = pair.Key == "unknown" ? (bool?)null : pair.Key == "true";
                HostColumn column = HostColumn.From(facts);
                Assert.Equal(pair.Value, column.Secured);
                Assert.Equal(!pair.Value, column.Supported);
            }
        }

        [Theory]
        [InlineData("createdby")]
        [InlineData("createdon")]
        [InlineData("modifiedby")]
        [InlineData("modifiedon")]
        public void each_of_the_four_system_columns_is_needed(string missing)
        {
            Assert.Equal(new[] { "createdby", "createdon", "modifiedby", "modifiedon" }, HostColumn.AuditColumns);

            HostColumnFacts facts = Facts();
            var found = new List<string>(facts.ColumnsFound);
            Assert.True(found.Remove(missing));
            facts.ColumnsFound = found;
            HostColumn column = HostColumn.From(facts);
            Assert.False(column.HasAuditColumns);
            Assert.False(column.Supported);
        }

        [Theory]
        [InlineData("OrganizationOwned", true)]
        [InlineData("UserOwned", false)]
        [InlineData("TeamOwned", false)]
        [InlineData("BusinessOwned", false)]
        [InlineData("BusinessParented", false)]
        [InlineData("None", false)]
        [InlineData("organizationowned", false)]
        [InlineData(null, false)]
        public void only_a_table_that_names_the_organization_as_owner_goes_the_way_of_the_privilege(string ownership, bool organization)
        {
            // Contract §6.5, building block S. Every other kind of ownership is asked for
            // with the access query. Whether that query answers for the kinds the contract
            // does not name is a point of the checklist, not something this test knows.
            HostColumnFacts facts = Facts();
            facts.Ownership = ownership;
            HostColumn column = HostColumn.From(facts);
            Assert.Equal(organization, column.OrganizationOwned);
            Assert.True(column.Supported);
        }

        [Fact]
        public void a_table_or_a_column_that_does_not_exist_is_nothing()
        {
            Assert.Null(HostColumn.From(null));

            HostColumnFacts noAnswer = Facts();
            noAnswer.ColumnsFound = null;
            Assert.Null(HostColumn.From(noAnswer));

            // The table is there, the column is not: only the system columns were found.
            HostColumnFacts noColumn = Facts();
            noColumn.ColumnsFound = new List<string> { "createdby", "createdon", "modifiedby", "modifiedon" };
            Assert.Null(HostColumn.From(noColumn));

            // Names are compared as they are.
            HostColumnFacts otherCase = Facts();
            otherCase.ColumnsFound = new List<string> { "Description", "createdby", "createdon", "modifiedby", "modifiedon" };
            Assert.Null(HostColumn.From(otherCase));
        }

        [Fact]
        public void the_model_hands_the_words_of_the_metadata_on_and_the_plug_in_reads_them()
        {
            // The same decisions, through the whole way: model, port, cache, building block.
            var world = new TextWorld();
            world.Account.AddColumn("fromlookup").Of = "primarycontactid";
            world.Account.AddColumn("unread").ValidForRead = null;
            world.Account.AddColumn("unknownsecurity").SecuredFact = null;
            world.Account.AddColumn("richbyformat").Format = "RichText";
            FakeHostTable activity = world.Platform.AddTable("task");
            activity.TableType = "Activity";
            activity.AddColumn("text");
            FakeHostTable provided = world.Platform.AddTable("external");
            provided.HasDataProvider = true;
            provided.AddColumn("text");

            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                Func<string, string, bool> supported = (table, column) =>
                    services.Metadata.Find(table, column, world.Now, true).Supported;
                Assert.True(supported(TextWorld.Table, TextWorld.Field));
                Assert.False(supported(TextWorld.Table, "fromlookup"));
                Assert.False(supported(TextWorld.Table, "unread"));
                Assert.False(supported(TextWorld.Table, "unknownsecurity"));
                Assert.False(supported(TextWorld.Table, "richbyformat"));
                Assert.True(supported("task", "text"));
                Assert.False(supported("external", "text"));
                return true;
            });
        }

        [Fact]
        public void a_table_whose_metadata_name_no_privilege_gives_nobody_the_right()
        {
            // The question is not asked: a privilege query without a name would be a call
            // that fails, and the model lets it fail.
            var noRead = new TextWorld();
            noRead.Account.ReadPrivilege = null;
            noRead.Send(TextWorld.Caller, noRead.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.HostNotReadable);

            var noWrite = new TextWorld();
            noWrite.Account.OrganizationOwned = true;
            noWrite.Account.WritePrivilege = string.Empty;
            string before = noWrite.ServiceRows();
            noWrite.Send(TextWorld.Caller, noWrite.SaveDraft(TextWorld.Markdown, TextWorld.Plain)).AssertRejected(TextErrors.HostNotWritable);
            Assert.Equal(before, noWrite.ServiceRows());

            var noCreate = new TextWorld();
            noCreate.Account.CreatePrivilege = null;
            noCreate.Send(TextWorld.Caller, noCreate.SaveUnboundDraft(TextWorld.Markdown, TextWorld.Plain)).AssertRejected(TextErrors.HostCreateDenied);

            foreach (TextWorld world in new[] { noRead, noWrite, noCreate })
            {
                foreach (string call in world.Platform.AllCalls)
                {
                    Assert.NotEqual("rights.privilege ", call);
                }
            }
        }
    }
}
