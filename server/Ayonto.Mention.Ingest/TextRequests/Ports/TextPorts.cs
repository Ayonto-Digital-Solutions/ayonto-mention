using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    // What the request logic needs from the platform, and nothing more. Everything that
    // decides anything lives on this side of these interfaces and knows no SDK type; the
    // adapters behind them only carry a call across. That is what lets the rules be
    // tested on any machine against a model of Dataverse.
    //
    // No method here is used to steer the flow by a caught error: a query answers with no
    // rows, a privilege or access question with an answer. A call that fails all the same
    // ends the request (contract §6.5).

    /// <summary>The order a query for rows of the tool table asks for.</summary>
    public enum RowOrder
    {
        None,
        KeyAscending,
        SavedOnDescending,

        /// <summary>By the number of the episode. As text, in the key, `10` would come before `9`.</summary>
        EpisodeDescending,
    }

    /// <summary>
    /// One query for rows of the tool table. Every condition that is set must hold; a
    /// condition that is not set does not restrict anything.
    /// </summary>
    public sealed class RowQuery
    {
        /// <summary>The row with this primary key.</summary>
        public Guid? Id { get; set; }

        /// <summary>The row with exactly this key.</summary>
        public string Key { get; set; }

        /// <summary>A search pattern for the key (<see cref="TextKeys.BeginsWithPattern"/>).</summary>
        public string KeyPattern { get; set; }

        /// <summary>Only keys that sort after this one.</summary>
        public string KeyAfter { get; set; }

        public Guid? OwnerId { get; set; }

        /// <summary>Owner and creator are this user: the plug-in's own rows.</summary>
        public Guid? GenuineFor { get; set; }

        public int? Kind { get; set; }

        public string PlainHash { get; set; }

        public string SourceField { get; set; }

        /// <summary>The expiry lies after this moment. Rows without an expiry do not match.</summary>
        public DateTime? ExpiresAfter { get; set; }

        /// <summary>Field states the clean-up has something to do with.</summary>
        public FieldStatesToEmpty ToEmpty { get; set; }

        /// <summary>The person who is mentioned.</summary>
        public string RecipientUserId { get; set; }

        /// <summary>The delivery was asked for after this moment. Rows it was not asked for do not match.</summary>
        public DateTime? DeliveryRequestedAfter { get; set; }

        /// <summary>Whether the episode of the mention is open.</summary>
        public bool? EpisodeOpen { get; set; }

        /// <summary>The status of the share of the mention (<see cref="ShareStatuses"/>).</summary>
        public int? ShareStatus { get; set; }

        /// <summary>Mentions the clean-up has something to do with.</summary>
        public MentionsToRequestAgain ToRequestAgain { get; set; }

        public RowOrder Order { get; set; }

        /// <summary>The most rows the query asks for. It never asks for more.</summary>
        public int Most { get; set; }

        /// <summary>The columns to read. Owner, creator, creation time and row version always come along.</summary>
        public IReadOnlyList<string> Columns { get; set; }
    }

    /// <summary>
    /// The condition of the clean-up for field states (contract §8.1). One of the three is
    /// enough: the row holds Markdown, its hash is not the one of the empty text, or it is
    /// not owned and created by this user. The second one finds the versions without any
    /// formatting: they hold the names of the people in a text.
    /// </summary>
    public sealed class FieldStatesToEmpty
    {
        public FieldStatesToEmpty(Guid notOwnedBy, string hashOfEmptyText)
        {
            NotOwnedBy = notOwnedBy;
            HashOfEmptyText = hashOfEmptyText;
        }

        public Guid NotOwnedBy { get; }

        public string HashOfEmptyText { get; }
    }

    /// <summary>
    /// The condition of the clean-up for mentions (contract §8.1). One of the three is
    /// enough: the row is not owned and created by this user, an e-mail of it was handed
    /// over and waits to be confirmed, or a channel or the share is still pending although
    /// the delivery was asked for before this moment.
    /// </summary>
    public sealed class MentionsToRequestAgain
    {
        public MentionsToRequestAgain(Guid notOwnedBy, DateTime requestedBefore)
        {
            NotOwnedBy = notOwnedBy;
            RequestedBefore = requestedBefore;
        }

        public Guid NotOwnedBy { get; }

        public DateTime RequestedBefore { get; }
    }

    /// <summary>
    /// A write hit a service row another request changed, deleted or created in the
    /// meantime: the row version no longer fits, the row is gone, or its key is taken.
    /// The expected conflict, as opposed to everything else that can go wrong.
    /// </summary>
    public sealed class RowConflictException : Exception
    {
        public RowConflictException()
        {
        }

        public RowConflictException(string message)
            : base(message)
        {
        }

        public RowConflictException(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>The three writes to a row of the tool table.</summary>
    public enum RowWrite
    {
        Create,
        Update,
        Delete,
    }

    /// <summary>
    /// Which fault of a write is the expected conflict (contract §6.10). The adapter hands
    /// the error code of the platform over and decides nothing: every code that is not
    /// named here for the write it came from stays what it is, and the request ends as
    /// `INTERNAL`.
    /// </summary>
    public static class RowConflicts
    {
        /// <summary>The row version of the write no longer fits (ConcurrencyVersionMismatch).</summary>
        public const int VersionMismatch = unchecked((int)0x80060882);

        /// <summary>The row is gone (ObjectDoesNotExist).</summary>
        public const int RowGone = unchecked((int)0x80040217);

        /// <summary>The alternate key is taken (DuplicateRecordEntityKey).</summary>
        public const int KeyTaken = unchecked((int)0x80060892);

        /// <summary>A row with this identity exists (DuplicateRecord).</summary>
        public const int DuplicateRecord = unchecked((int)0x80040237);

        public static bool IsExpected(RowWrite write, int errorCode)
        {
            switch (write)
            {
                case RowWrite.Create:
                    return errorCode == KeyTaken || errorCode == DuplicateRecord;
                case RowWrite.Update:
                case RowWrite.Delete:
                    return errorCode == VersionMismatch || errorCode == RowGone;
                default:
                    return false;
            }
        }
    }

    /// <summary>
    /// A row was read without a row version and is about to be written in a way that
    /// depends on one. Writing it unchecked instead would lose the update of another
    /// request without anybody noticing, so the request ends here.
    /// </summary>
    public sealed class RowVersionMissingException : Exception
    {
        public RowVersionMissingException()
            : base("a row without a row version cannot be written depending on one")
        {
        }

        public RowVersionMissingException(string message)
            : base(message)
        {
        }

        public RowVersionMissingException(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>The rows of the tool table, read and written through the SYSTEM access.</summary>
    public interface ITextRows
    {
        /// <summary>A query, never a retrieve: nothing found is an empty list.</summary>
        IReadOnlyList<TextRow> Query(RowQuery query);

        /// <summary>Creates a row without an id; the server assigns it. A taken key is a <see cref="RowConflictException"/>.</summary>
        Guid Create(RowValues values);

        /// <summary>
        /// Changes a row if it still has this row version. A row changed or deleted in the
        /// meantime is a <see cref="RowConflictException"/>. The version is never empty:
        /// <see cref="TextRow.VersionForWrite"/> sees to that.
        /// </summary>
        void Update(Guid id, RowValues changes, string version);

        /// <summary>
        /// The write that is a lock: without a row version, so that requests that meet at
        /// the row queue up instead of failing. Only for the rows the contract names for it.
        /// </summary>
        void UpdateLocking(Guid id, RowValues changes);

        /// <summary>Deletes a row if it still has this row version. A row changed or already gone is a <see cref="RowConflictException"/>.</summary>
        void Delete(Guid id, string version);
    }

    /// <summary>What kind of table a host table is.</summary>
    public enum HostTableKind
    {
        Standard,
        Virtual,
        Elastic,
        Other,
    }

    /// <summary>What kind of column a host column is.</summary>
    public enum HostColumnKind
    {
        SingleLineText,
        MultiLineText,
        Other,
    }

    /// <summary>
    /// What the metadata say about one host table and column, in the platform's own
    /// words. The adapter fills this in and draws no conclusion from it; what the words
    /// mean is decided in <see cref="HostColumn.From"/>.
    /// </summary>
    public sealed class HostColumnFacts
    {
        public string Table { get; set; }

        public string Column { get; set; }

        /// <summary>`TableType` of the table: `Standard`, `Activity`, `Virtual`, `Elastic`.</summary>
        public string TableType { get; set; }

        /// <summary>The table names a data provider (`DataProviderId` has a value).</summary>
        public bool HasDataProvider { get; set; }

        /// <summary>`OwnershipType` of the table by name, e.g. `UserOwned` or `OrganizationOwned`.</summary>
        public string Ownership { get; set; }

        public string PrimaryIdColumn { get; set; }

        /// <summary>The logical names of the columns the query found, of the five it asked for.</summary>
        public IReadOnlyCollection<string> ColumnsFound { get; set; }

        /// <summary>`AttributeType` of the host column by name, e.g. `String` or `Memo`.</summary>
        public string ColumnType { get; set; }

        /// <summary>`AttributeOf` of the host column: set for a name that belongs to another column.</summary>
        public string ColumnOf { get; set; }

        /// <summary>`IsValidForRead` of the host column.</summary>
        public bool? ValidForRead { get; set; }

        /// <summary>`Format` of the host column by name.</summary>
        public string Format { get; set; }

        /// <summary>`FormatName` of the host column.</summary>
        public string FormatName { get; set; }

        /// <summary>`IsSecured` of the host column.</summary>
        public bool? Secured { get; set; }

        public string ReadPrivilege { get; set; }

        public string WritePrivilege { get; set; }

        public string CreatePrivilege { get; set; }
    }

    /// <summary>What the metadata say about one host table and column.</summary>
    public sealed class HostColumn
    {
        /// <summary>The four system columns the adoption rule reads.</summary>
        public static readonly IReadOnlyList<string> AuditColumns =
            new[] { "createdby", "createdon", "modifiedby", "modifiedon" };

        private const string StandardTable = "Standard";
        private const string ActivityTable = "Activity";
        private const string VirtualTable = "Virtual";
        private const string ElasticTable = "Elastic";
        private const string OrganizationOwnership = "OrganizationOwned";
        private const string SingleLineType = "String";
        private const string MultiLineType = "Memo";
        private const string RichTextFormat = "RichText";

        public string Table { get; set; }

        public string Column { get; set; }

        public HostTableKind TableKind { get; set; }

        /// <summary>The table has `createdby`, `createdon`, `modifiedby` and `modifiedon`.</summary>
        public bool HasAuditColumns { get; set; }

        /// <summary>The table belongs to the organization: no row has an owner.</summary>
        public bool OrganizationOwned { get; set; }

        public string PrimaryIdColumn { get; set; }

        public HostColumnKind ColumnKind { get; set; }

        /// <summary>The column is formatted as rich text.</summary>
        public bool RichText { get; set; }

        /// <summary>Column security is switched on for the column.</summary>
        public bool Secured { get; set; }

        public string ReadPrivilege { get; set; }

        public string WritePrivilege { get; set; }

        public string CreatePrivilege { get; set; }

        /// <summary>
        /// Reads the platform's words. Null if the table or the column does not exist.
        ///
        /// Where the metadata leave something open, the answer is the one that keeps
        /// content in: a table counts as a standard table only if it says so (an activity
        /// table is one), and with a data provider it is virtual whatever else it says. A
        /// column is a text column only if it stores a text of its own and says that it can
        /// be read; the name that belongs to a lookup or a choice is no column anybody
        /// writes. A column counts as free of column security only if it says so.
        /// </summary>
        public static HostColumn From(HostColumnFacts facts)
        {
            if (facts == null || facts.ColumnsFound == null || !Contains(facts.ColumnsFound, facts.Column))
            {
                return null;
            }

            int audit = 0;
            foreach (string name in AuditColumns)
            {
                audit += Contains(facts.ColumnsFound, name) ? 1 : 0;
            }

            return new HostColumn
            {
                Table = facts.Table,
                Column = facts.Column,
                TableKind = TableKindOf(facts),
                HasAuditColumns = audit == AuditColumns.Count,
                OrganizationOwned = string.Equals(facts.Ownership, OrganizationOwnership, StringComparison.Ordinal),
                PrimaryIdColumn = facts.PrimaryIdColumn,
                ColumnKind = ColumnKindOf(facts),
                RichText = IsRichText(facts.Format) || IsRichText(facts.FormatName),
                Secured = facts.Secured != false,
                ReadPrivilege = facts.ReadPrivilege,
                WritePrivilege = facts.WritePrivilege,
                CreatePrivilege = facts.CreatePrivilege,
            };
        }

        private static bool Contains(IReadOnlyCollection<string> names, string name)
        {
            if (string.IsNullOrEmpty(name))
            {
                return false;
            }

            foreach (string candidate in names)
            {
                if (string.Equals(candidate, name, StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }

        private static HostTableKind TableKindOf(HostColumnFacts facts)
        {
            if (facts.HasDataProvider || string.Equals(facts.TableType, VirtualTable, StringComparison.Ordinal))
            {
                return HostTableKind.Virtual;
            }

            if (string.Equals(facts.TableType, ElasticTable, StringComparison.Ordinal))
            {
                return HostTableKind.Elastic;
            }

            return string.Equals(facts.TableType, StandardTable, StringComparison.Ordinal)
                || string.Equals(facts.TableType, ActivityTable, StringComparison.Ordinal)
                ? HostTableKind.Standard
                : HostTableKind.Other;
        }

        private static HostColumnKind ColumnKindOf(HostColumnFacts facts)
        {
            if (!string.IsNullOrEmpty(facts.ColumnOf) || facts.ValidForRead != true)
            {
                return HostColumnKind.Other;
            }

            if (string.Equals(facts.ColumnType, SingleLineType, StringComparison.Ordinal))
            {
                return HostColumnKind.SingleLineText;
            }

            return string.Equals(facts.ColumnType, MultiLineType, StringComparison.Ordinal)
                ? HostColumnKind.MultiLineText
                : HostColumnKind.Other;
        }

        private static bool IsRichText(string format)
        {
            return string.Equals(format, RichTextFormat, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Building block `U` (contract §6.5): a standard table with the four system
        /// columns, and a plain text column without rich text and without column security.
        /// </summary>
        public bool Supported
        {
            get
            {
                return TableKind == HostTableKind.Standard
                    && HasAuditColumns
                    && (ColumnKind == HostColumnKind.SingleLineText || ColumnKind == HostColumnKind.MultiLineText)
                    && !RichText
                    && !Secured;
            }
        }
    }

    /// <summary>The metadata of host tables and of the tool table's key, asked as SYSTEM and without a cache.</summary>
    public interface IHostMetadataSource
    {
        /// <summary>
        /// What the metadata say about table and column, unread. A table that does not
        /// exist is null, not an error; a column that does not exist is missing from
        /// <see cref="HostColumnFacts.ColumnsFound"/>. A lookup that fails throws, and the
        /// request ends.
        /// </summary>
        HostColumnFacts Find(string table, string column);

        /// <summary>Whether the index of the tool table's alternate key is active.</summary>
        bool KeyIndexActive();
    }

    /// <summary>One host record as a query on its primary key delivered it.</summary>
    public sealed class HostRecord
    {
        public HostRecord(string plainText, Guid createdBy, DateTime createdOn, Guid modifiedBy, DateTime modifiedOn)
        {
            PlainText = plainText ?? string.Empty;
            CreatedBy = createdBy;
            CreatedOn = createdOn;
            ModifiedBy = modifiedBy;
            ModifiedOn = modifiedOn;
        }

        /// <summary>The value of the host column. An empty column is the empty text.</summary>
        public string PlainText { get; }

        public Guid CreatedBy { get; }

        public DateTime CreatedOn { get; }

        public Guid ModifiedBy { get; }

        public DateTime ModifiedOn { get; }
    }

    /// <summary>
    /// What a query as the caller says about a user, in the platform's own words. A value
    /// the query did not deliver is null.
    /// </summary>
    public sealed class HostUser
    {
        /// <summary>The access modes that are not people: Support User and Non-interactive.</summary>
        public const int SupportAccess = 3;
        public const int NonInteractiveAccess = 4;

        public HostUser(bool? disabled, bool isApplication, int? accessMode)
        {
            Disabled = disabled;
            IsApplication = isApplication;
            AccessMode = accessMode;
        }

        /// <summary>`isdisabled`.</summary>
        public bool? Disabled { get; }

        /// <summary>`applicationid` has a value: an identity for code.</summary>
        public bool IsApplication { get; }

        /// <summary>`accessmode`.</summary>
        public int? AccessMode { get; }

        /// <summary>
        /// An active account of a person. The same accounts are left out as in the search of
        /// the control. What was not delivered counts against it.
        /// </summary>
        public bool IsActivePerson
        {
            get
            {
                return Disabled == false
                    && !IsApplication
                    && AccessMode.HasValue
                    && AccessMode.Value != SupportAccess
                    && AccessMode.Value != NonInteractiveAccess;
            }
        }
    }

    /// <summary>Host records, read by a query on the primary key and never by a retrieve.</summary>
    public interface IHostRecords
    {
        /// <summary>
        /// Reads the record with the identity of a user, or as SYSTEM when no user is named.
        /// A record that does not exist or that the user may not read is null.
        /// </summary>
        HostRecord Find(HostColumn column, string recordId, Guid? asUser);

        /// <summary>
        /// A user as another one sees them. Somebody who does not exist or whom the asking
        /// user may not read is null, and nothing tells the two apart.
        /// </summary>
        HostUser FindUser(Guid userId, Guid asUser);
    }

    /// <summary>What a user may do with one record.</summary>
    public sealed class RecordAccess
    {
        public RecordAccess(bool read, bool write, bool share)
        {
            Read = read;
            Write = write;
            Share = share;
        }

        public bool Read { get; }

        public bool Write { get; }

        /// <summary>The user may share the record with others.</summary>
        public bool Share { get; }
    }

    /// <summary>Questions about rights, asked as SYSTEM. Each one has an answer; none throws for "no".</summary>
    public interface IRights
    {
        /// <summary>The privilege query: whether the user holds the privilege, teams included.</summary>
        bool HasPrivilege(Guid userId, string privilegeName);

        /// <summary>The access query: what the user may do with one record.</summary>
        RecordAccess Access(Guid userId, HostColumn column, string recordId);

        /// <summary>Whether the user exists and is not disabled.</summary>
        bool IsActiveUser(Guid userId);
    }

    /// <summary>Everything one step works with.</summary>
    public sealed class TextServices
    {
        public TextServices(
            ITextRows rows,
            IHostRecords hosts,
            IRights rights,
            HostMetadata metadata,
            IDeliveryPlatform delivery,
            Guid systemUserId)
        {
            Rows = rows;
            Hosts = hosts;
            Rights = rights;
            Metadata = metadata;
            Delivery = delivery;
            SystemUserId = systemUserId;
        }

        public ITextRows Rows { get; }

        public IHostRecords Hosts { get; }

        public IRights Rights { get; }

        public HostMetadata Metadata { get; }

        /// <summary>What only the delivery of mentions, their shares and their e-mails need.</summary>
        public IDeliveryPlatform Delivery { get; }

        /// <summary>The id of the SYSTEM user, found out with `WhoAmI` over the SYSTEM access.</summary>
        public Guid SystemUserId { get; }
    }
}
