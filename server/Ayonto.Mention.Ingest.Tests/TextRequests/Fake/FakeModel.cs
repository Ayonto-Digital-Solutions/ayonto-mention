using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>A service call that failed for a reason that is not the expected conflict at a service row.</summary>
    public sealed class FakeFault : Exception
    {
        public FakeFault(string message)
            : base(message)
        {
        }

        public FakeFault(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>
    /// What a client gets when a call fails. A violation the plug-in reported carries
    /// `AYONTO_TEXT|CODE|detail` somewhere in the text, with words of the platform
    /// around it; a fault of the platform itself carries no such text (contract §6.13,
    /// point 7).
    /// </summary>
    public sealed class FakeRequestError : Exception
    {
        private static readonly Regex PluginText = new Regex(
            "AYONTO_TEXT\\|([A-Z][A-Z0-9_]*)\\|([^\\r\\n]*?)(?= \\[platform\\]|$)",
            RegexOptions.CultureInvariant);

        public FakeRequestError(string message, Exception innerException)
            : base(message, innerException)
        {
            Match match = PluginText.Match(message);
            if (match.Success)
            {
                PluginCode = match.Groups[1].Value;
                PluginDetail = match.Groups[2].Value;
            }
        }

        /// <summary>The code the plug-in reported, or null if the platform failed by itself.</summary>
        public string PluginCode { get; }

        public string PluginDetail { get; }
    }

    public sealed class FakeUser
    {
        /// <summary>The Read privilege on the table of users. Everybody has it unless a test takes it away.</summary>
        public const string ReadPrivilege = "prvReadUser";

        /// <summary>The values of `accessmode`: a person who reads and writes, and the two that are none.</summary>
        public const int ReadWriteAccess = 0;
        public const int SupportAccess = 3;
        public const int NonInteractiveAccess = 4;

        private readonly HashSet<string> _privileges = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<Guid> _hiddenFrom = new HashSet<Guid>();

        public FakeUser(Guid id)
        {
            Id = id;
            Active = true;
            AccessMode = ReadWriteAccess;
            _privileges.Add(ReadPrivilege);
        }

        public Guid Id { get; }

        public bool Active { get; set; }

        public HashSet<string> Privileges
        {
            get { return _privileges; }
        }

        /// <summary>`isdisabled` as a query delivers it; null if it does not (<see cref="HidesDisabled"/>).</summary>
        public bool? DisabledFact
        {
            get { return HidesDisabled ? null : (bool?)!Active; }
        }

        /// <summary>The query does not deliver `isdisabled`.</summary>
        public bool HidesDisabled { get; set; }

        /// <summary>An identity for code: `applicationid` is set.</summary>
        public bool IsApplication { get; set; }

        /// <summary>`accessmode`. Null: the query does not deliver it.</summary>
        public int? AccessMode { get; set; }

        /// <summary>Who may not read this user. For them it is as if there were none.</summary>
        public HashSet<Guid> HiddenFrom
        {
            get { return _hiddenFrom; }
        }
    }

    /// <summary>
    /// One column of a host table, in the words of the metadata. The three properties at
    /// the end are shorthands a test sets; what the plug-in is told are the words.
    /// </summary>
    public sealed class FakeHostColumn
    {
        private readonly HashSet<Guid> _readers = new HashSet<Guid>();

        public FakeHostColumn()
        {
            Type = "Memo";
            ValidForRead = true;
            Format = "Text";
            FormatName = "Text";
            SecuredFact = false;
        }

        /// <summary>`AttributeType` by name.</summary>
        public string Type { get; set; }

        /// <summary>`AttributeOf`.</summary>
        public string Of { get; set; }

        /// <summary>`IsValidForRead`.</summary>
        public bool? ValidForRead { get; set; }

        /// <summary>`Format` by name.</summary>
        public string Format { get; set; }

        /// <summary>`FormatName`.</summary>
        public string FormatName { get; set; }

        /// <summary>`IsSecured`.</summary>
        public bool? SecuredFact { get; set; }

        /// <summary>Who may read the column while it is secured. For anybody else it is empty.</summary>
        public HashSet<Guid> Readers
        {
            get { return _readers; }
        }

        public HostColumnKind Kind
        {
            set
            {
                Type = value == HostColumnKind.SingleLineText ? "String"
                    : value == HostColumnKind.MultiLineText ? "Memo"
                    : "Integer";
            }
        }

        public bool RichText
        {
            set { FormatName = value ? "RichText" : "Text"; }
        }

        public bool Secured
        {
            set { SecuredFact = value; }
        }
    }

    public sealed class FakeHostRecord
    {
        private readonly Dictionary<string, string> _text = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly HashSet<Guid> _readers = new HashSet<Guid>();
        private readonly HashSet<Guid> _writers = new HashSet<Guid>();
        private readonly HashSet<Guid> _sharers = new HashSet<Guid>();

        public Guid Id { get; set; }

        /// <summary>The value of each text column. A column that is not named is empty.</summary>
        public Dictionary<string, string> Text
        {
            get { return _text; }
        }

        public Guid CreatedBy { get; set; }

        public DateTime CreatedOn { get; set; }

        public Guid ModifiedBy { get; set; }

        public DateTime ModifiedOn { get; set; }

        /// <summary>Who has read access to this record.</summary>
        public HashSet<Guid> Readers
        {
            get { return _readers; }
        }

        /// <summary>Who has write access to this record.</summary>
        public HashSet<Guid> Writers
        {
            get { return _writers; }
        }

        /// <summary>Who may share this record.</summary>
        public HashSet<Guid> Sharers
        {
            get { return _sharers; }
        }
    }

    public sealed class FakeHostTable
    {
        private readonly Dictionary<string, FakeHostColumn> _columns =
            new Dictionary<string, FakeHostColumn>(StringComparer.Ordinal);

        private readonly Dictionary<Guid, FakeHostRecord> _records = new Dictionary<Guid, FakeHostRecord>();

        public FakeHostTable(string name)
        {
            Name = name;
            TableType = "Standard";
            Ownership = "UserOwned";
            HasAuditColumns = true;
            ReadPrivilege = "prvRead" + name;
            WritePrivilege = "prvWrite" + name;
            CreatePrivilege = "prvCreate" + name;
        }

        public string Name { get; }

        /// <summary>`TableType`, in the words of the metadata.</summary>
        public string TableType { get; set; }

        /// <summary>The table names a data provider.</summary>
        public bool HasDataProvider { get; set; }

        /// <summary>`OwnershipType` by name.</summary>
        public string Ownership { get; set; }

        public HostTableKind Kind
        {
            set
            {
                TableType = value == HostTableKind.Standard ? "Standard"
                    : value == HostTableKind.Virtual ? "Virtual"
                    : value == HostTableKind.Elastic ? "Elastic"
                    : null;
            }
        }

        public bool HasAuditColumns { get; set; }

        /// <summary>The rows have no owner: the access query has no answer for them.</summary>
        public bool OrganizationOwned
        {
            get { return string.Equals(Ownership, "OrganizationOwned", StringComparison.Ordinal); }
            set { Ownership = value ? "OrganizationOwned" : "UserOwned"; }
        }

        public Dictionary<string, FakeHostColumn> Columns
        {
            get { return _columns; }
        }

        public Dictionary<Guid, FakeHostRecord> Records
        {
            get { return _records; }
        }

        /// <summary>The name of the privilege as the metadata give it; null if they give none.</summary>
        public string ReadPrivilege { get; set; }

        public string WritePrivilege { get; set; }

        public string CreatePrivilege { get; set; }

        public FakeHostColumn AddColumn(string name)
        {
            var column = new FakeHostColumn();
            _columns[name] = column;
            return column;
        }

        public FakeHostRecord AddRecord(Guid id, string column, string text, Guid createdBy, DateTime createdOn)
        {
            var record = new FakeHostRecord
            {
                Id = id,
                CreatedBy = createdBy,
                CreatedOn = createdOn,
                ModifiedBy = createdBy,
                ModifiedOn = createdOn,
            };
            record.Text[column] = text;
            _records[id] = record;
            return record;
        }
    }

    /// <summary>One row of the tool table as the model keeps it.</summary>
    public sealed class FakeRow
    {
        private readonly HashSet<Guid> _sharedWith = new HashSet<Guid>();

        public Guid Id { get; set; }

        public string Version { get; set; }

        public Guid OwnerId { get; set; }

        public Guid CreatedBy { get; set; }

        public DateTime CreatedOn { get; set; }

        public RowValues Values { get; set; }

        /// <summary>The users the row is shared with. A new row has no share, whatever lay under its key before.</summary>
        public HashSet<Guid> SharedWith
        {
            get { return _sharedWith; }
        }

        public string Key
        {
            get { return Values.Text(TextColumns.Key); }
        }

        public int? Kind
        {
            get { return Values.Number(TextColumns.Kind); }
        }

        public FakeRow Clone()
        {
            var copy = new FakeRow
            {
                Id = Id,
                Version = Version,
                OwnerId = OwnerId,
                CreatedBy = CreatedBy,
                CreatedOn = CreatedOn,
                Values = Values.Copy(),
            };
            foreach (Guid user in _sharedWith)
            {
                copy._sharedWith.Add(user);
            }

            return copy;
        }
    }
}
