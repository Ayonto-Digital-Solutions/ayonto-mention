using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The one way the plug-in reads and writes its own rows (contract §6.4).
    ///
    /// The key alone does not make a service row. Only a row owned and created by SYSTEM
    /// is the plug-in's own; any other under the same key was planted. Reading treats a
    /// planted row as absent. Writing deletes it and creates a new one in the same
    /// operation: nothing is read from it, nothing taken over, and it is never assigned,
    /// so its former owner has no hold on what is written afterwards.
    /// </summary>
    internal sealed class ServiceRows
    {
        private readonly ITextRows _rows;
        private readonly Guid _systemUserId;

        public ServiceRows(TextServices services)
        {
            _rows = services.Rows;
            _systemUserId = services.SystemUserId;
        }

        public Guid SystemUserId
        {
            get { return _systemUserId; }
        }

        /// <summary>
        /// Step 1 of every write: the row under the key, planted or not, with owner,
        /// creator and row version. Null if there is none.
        /// </summary>
        public TextRow Find(string key, params string[] columns)
        {
            IReadOnlyList<TextRow> found = _rows.Query(new RowQuery
            {
                Key = key,
                Most = 1,
                Columns = WithKey(columns),
            });
            return found.Count == 0 ? null : found[0];
        }

        /// <summary>The row if it is the plug-in's own; a planted one is as good as none.</summary>
        public TextRow Genuine(TextRow found)
        {
            return found != null && found.IsGenuine(_systemUserId) ? found : null;
        }

        public IReadOnlyList<TextRow> Query(RowQuery query)
        {
            return _rows.Query(query);
        }

        /// <summary>
        /// Steps 2 to 4. No row: create. The plug-in's own row: change it, and only if it
        /// is unchanged since it was read. A planted row: delete it and create a new one.
        /// `values` are all columns of the row; a column to be emptied is in it with null.
        /// </summary>
        public Guid Write(TextRow found, int kind, string key, RowValues values)
        {
            if (found != null && found.IsGenuine(_systemUserId))
            {
                _rows.Update(found.Id, values, found.VersionForWrite());
                return found.Id;
            }

            if (found != null)
            {
                _rows.Delete(found.Id, found.VersionForWrite());
            }

            return _rows.Create(Complete(kind, key, values));
        }

        /// <summary>
        /// The write that is a lock: without a check of the row version, and before the
        /// content of the row is read. Requests that meet here queue up instead of failing.
        /// </summary>
        public Guid WriteLocking(TextRow found, int kind, string key, RowValues whenThere, RowValues whenCreated)
        {
            if (found != null && found.IsGenuine(_systemUserId))
            {
                _rows.UpdateLocking(found.Id, whenThere);
                return found.Id;
            }

            if (found != null)
            {
                _rows.Delete(found.Id, found.VersionForWrite());
            }

            return _rows.Create(Complete(kind, key, whenCreated));
        }

        /// <summary>
        /// A write without a check of the row version: to a row this request holds the lock of
        /// or has itself created, or of a value that is there already.
        /// </summary>
        public void WriteLocked(Guid id, RowValues values)
        {
            _rows.UpdateLocking(id, values);
        }

        /// <summary>Deletes a row if it is unchanged since it was read. A row already gone is the expected conflict.</summary>
        public void Delete(TextRow row)
        {
            _rows.Delete(row.Id, row.VersionForWrite());
        }

        private static RowValues Complete(int kind, string key, RowValues values)
        {
            RowValues complete = values.Copy();
            complete[TextColumns.Key] = key;
            complete[TextColumns.Name] = key;
            complete[TextColumns.Kind] = kind;
            complete[TextColumns.SchemaVersion] = TextRules.SchemaVersion;
            return complete;
        }

        private static IReadOnlyList<string> WithKey(string[] columns)
        {
            var all = new List<string> { TextColumns.Key };
            if (columns != null)
            {
                all.AddRange(columns);
            }

            return all;
        }
    }

    /// <summary>How a request ended: done with a result, or rejected with a code.</summary>
    internal sealed class RequestOutcome
    {
        private RequestOutcome(string code, string result)
        {
            Code = code;
            Result = result;
            Output = new Dictionary<string, object>(StringComparer.Ordinal);
        }

        /// <summary>The code of the rejection. Null: done.</summary>
        public string Code { get; }

        /// <summary>The result as one JSON object, or null for none.</summary>
        public string Result { get; }

        /// <summary>The output columns of a result worked out at retrieve.</summary>
        public Dictionary<string, object> Output { get; }

        public bool IsDone
        {
            get { return Code == null; }
        }

        public static RequestOutcome Done(string result)
        {
            return new RequestOutcome(null, result);
        }

        public static RequestOutcome Rejected(string code)
        {
            return new RequestOutcome(code, null);
        }

        /// <summary>The one rejection that says something: `DRAFT_OUTDATED` with the stored sequence number.</summary>
        public static RequestOutcome Rejected(string code, string result)
        {
            return new RequestOutcome(code, result);
        }
    }

    /// <summary>One request while it is worked on: who asks, for what, and at which moment.</summary>
    internal sealed class RequestContext
    {
        public RequestContext(TextServices services, RowValues request, Guid callerId, DateTime now, bool atCreate)
        {
            Services = services;
            Rows = new ServiceRows(services);
            Request = request;
            CallerId = callerId;
            Caller = TextKeys.IdText(callerId);
            Now = now;
            AtCreate = atCreate;
        }

        public TextServices Services { get; }

        public ServiceRows Rows { get; }

        /// <summary>The parameters of the request, from the row.</summary>
        public RowValues Request { get; }

        /// <summary>The caller; in the result step the user who retrieves.</summary>
        public Guid CallerId { get; }

        /// <summary>The caller's id as text, the way keys and columns hold it.</summary>
        public string Caller { get; }

        /// <summary>The plug-in time of the step. Every time the request writes is this one value.</summary>
        public DateTime Now { get; }

        /// <summary>True in the processing step, false in the result step, which writes nothing.</summary>
        public bool AtCreate { get; }

        public string Table
        {
            get { return Request.Text(TextColumns.RecordTable); }
        }

        public string Field
        {
            get { return Request.Text(TextColumns.SourceField); }
        }

        public string RecordId
        {
            get { return Request.Text(TextColumns.RecordId); }
        }

        public string DraftId
        {
            get { return Request.Text(TextColumns.DraftId); }
        }
    }

    /// <summary>
    /// The building blocks every request about a field starts with (contract §6.5): `E`
    /// column enabled, `U` column supported, `L` record readable. Each remembers what it
    /// found, because the later checks work on the same row and the same record.
    /// </summary>
    internal sealed class FieldChecks
    {
        private readonly RequestContext _request;
        private RecordAccess _callersAccess;

        public FieldChecks(RequestContext request)
        {
            _request = request;
        }

        /// <summary>The settings of the column, from its own settings row or the defaults.</summary>
        public ColumnSettings Settings { get; private set; }

        /// <summary>The plug-in's own settings row, if there is one.</summary>
        public TextRow SettingsRow { get; private set; }

        /// <summary>What the metadata say about table and column, once `U` was asked.</summary>
        public HostColumn Column { get; private set; }

        /// <summary>The host record as the caller sees it, once `L` was passed.</summary>
        public HostRecord Record { get; private set; }

        /// <summary>`E`: an own settings row with `enabled: true`.</summary>
        public bool Enabled()
        {
            SettingsRow = _request.Rows.Genuine(_request.Rows.Find(
                TextKeys.Settings(_request.Table, _request.Field),
                TextColumns.Data,
                TextColumns.Version));
            Settings = SettingsRow == null
                ? ColumnSettings.Defaults()
                : ColumnSettings.FromStored(SettingsRow.Values.Text(TextColumns.Data));
            return SettingsRow != null && Settings.Enabled;
        }

        /// <summary>
        /// `U`. `fresh` asks the metadata without the cache: every request that changes a
        /// service row because of the host value or the settings asks so.
        /// </summary>
        public bool Supported(bool fresh)
        {
            Column = _request.Services.Metadata.Find(_request.Table, _request.Field, _request.Now, fresh);
            return Column != null && Column.Supported;
        }

        /// <summary>
        /// `L`: first the privilege, and without it nothing is queried; then a query on the
        /// primary key with the caller's identity. Never a retrieve.
        /// </summary>
        public bool Readable()
        {
            if (!Holds(_request.Services.Rights, _request.CallerId, Column.ReadPrivilege))
            {
                return false;
            }

            Record = _request.Services.Hosts.Find(Column, _request.RecordId, _request.CallerId);
            return Record != null;
        }

        /// <summary>`S` for the caller, only after `L`.</summary>
        public bool Writable()
        {
            if (Column.OrganizationOwned)
            {
                return Holds(_request.Services.Rights, _request.CallerId, Column.WritePrivilege);
            }

            _callersAccess = _request.Services.Rights.Access(_request.CallerId, Column, _request.RecordId);
            return _callersAccess.Write;
        }

        /// <summary>
        /// Whether the caller may share the record, from the answer `S` got. The rows of a
        /// table of the organization have no owner and cannot be shared by anybody.
        /// </summary>
        public bool Shareable()
        {
            return _callersAccess != null && _callersAccess.Share;
        }

        /// <summary>
        /// `S` for somebody else, the editor of a draft: the user exists and is active, and
        /// has read and write access to the record. That the record exists the reader has
        /// shown with `L`.
        /// </summary>
        public bool WritableFor(Guid editorId)
        {
            if (editorId == _request.CallerId)
            {
                return Writable();
            }

            IRights rights = _request.Services.Rights;
            if (!rights.IsActiveUser(editorId))
            {
                return false;
            }

            if (Column.OrganizationOwned)
            {
                return Holds(rights, editorId, Column.ReadPrivilege)
                    && Holds(rights, editorId, Column.WritePrivilege);
            }

            RecordAccess access = rights.Access(editorId, Column, _request.RecordId);
            return access.Read && access.Write;
        }

        /// <summary>`A`: the caller may create rows in the host table.</summary>
        public bool MayCreate()
        {
            return Holds(_request.Services.Rights, _request.CallerId, Column.CreatePrivilege);
        }

        /// <summary>
        /// The privilege query. A table whose metadata name no such privilege gives nobody
        /// the right, and the question is not asked: a query for a privilege without a name
        /// would be a call that fails.
        /// </summary>
        private static bool Holds(IRights rights, Guid userId, string privilege)
        {
            return !string.IsNullOrEmpty(privilege) && rights.HasPrivilege(userId, privilege);
        }

        /// <summary>`V`: the caller holds the Write privilege on the tool table.</summary>
        public static bool IsAdmin(RequestContext request)
        {
            return request.Services.Rights.HasPrivilege(request.CallerId, AdminPrivilege);
        }

        /// <summary>The Write privilege on the tool table, the mark of the administration role.</summary>
        public const string AdminPrivilege = "prvWrite" + TextColumns.TableSchemaName;

        /// <summary>The first three steps of most check orders. Null: all passed.</summary>
        public string EnabledSupportedReadable(bool fresh)
        {
            if (!Enabled())
            {
                return TextErrors.ColumnNotEnabled;
            }

            if (!Supported(fresh))
            {
                return TextErrors.ColumnNotSupported;
            }

            return Readable() ? null : TextErrors.HostNotReadable;
        }
    }
}
