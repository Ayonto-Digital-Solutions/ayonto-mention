using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// A model of the part of Dataverse the request plug-in lives in (contract §6.13).
    ///
    /// It is not a stub that answers what a test tells it to. It keeps rows with an id,
    /// an owner, a creator, shares and a row version, host tables with records and
    /// rights, users, and a clock a test sets; and it runs the pipeline itself: a create,
    /// update, delete, restore or retrieve by a user calls the steps of the plug-in in
    /// the stages they are registered for, and every write the plug-in makes through its
    /// SYSTEM access runs those steps again, one level further down. Whether the plug-in
    /// knows its own writes is therefore tested, not assumed.
    ///
    /// **A call is a transaction.** Everything a request writes becomes visible when the
    /// call ends well and disappears when it throws. After the first service call that
    /// fails, every further one fails too, and the call ends as an error even if the
    /// code under test caught the failure: that is what the platform does once a
    /// transaction is lost.
    ///
    /// **It is strict where the platform is.** A query for host records as a user without
    /// the Read privilege fails instead of answering with nothing; the access query fails
    /// for a record or a user that does not exist; a query delivers only the columns it
    /// asked for; a search pattern treats `_` as a wildcard. Code that leans on a
    /// kindness the platform does not have fails here first.
    ///
    /// **Two requests at once** are modelled by interleaving, not by threads:
    /// <see cref="BeforeCall"/> lets a test run a second request in the middle of a
    /// first. The second sees what is committed, not what the first has written so far.
    /// Where the second would have to wait for a row the first has written, the model
    /// stops with an error, because a single thread cannot wait for itself; such a test
    /// has to interleave before the first one's write.
    /// </summary>
    public sealed partial class FakePlatform
    {
        public static readonly Guid SystemUserId = new Guid("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");

        public const string CreatePrivilege = "prvCreate" + TextColumns.TableSchemaName;
        public const string ReadPrivilege = "prvRead" + TextColumns.TableSchemaName;
        public const string WritePrivilege = "prvWrite" + TextColumns.TableSchemaName;
        public const string DeletePrivilege = "prvDelete" + TextColumns.TableSchemaName;

        private const string CreateMessage = "Create";
        private const string UpdateMessage = "Update";
        private const string DeleteMessage = "Delete";
        private const string RestoreMessage = "Restore";
        private const string RetrieveMessage = "Retrieve";

        // What the platform adds to the attributes of a create before stage 20, or knows as
        // a system column. None of them is stored by the model.
        private static readonly HashSet<string> SystemAttributes = new HashSet<string>(StringComparer.Ordinal)
        {
            "ownerid", "statecode", "statuscode", "createdon", "modifiedon", "createdby", "modifiedby",
            "owningbusinessunit", "owninguser", "owningteam", "overriddencreatedon", "importsequencenumber",
            "createdonbehalfby", "modifiedonbehalfby",
        };

        private readonly Dictionary<Guid, FakeRow> _committed = new Dictionary<Guid, FakeRow>();
        private readonly Dictionary<Guid, FakeRow> _bin = new Dictionary<Guid, FakeRow>();
        private readonly Dictionary<Guid, FakeUser> _users = new Dictionary<Guid, FakeUser>();
        private readonly Dictionary<string, FakeHostTable> _tables =
            new Dictionary<string, FakeHostTable>(StringComparer.Ordinal);

        private readonly List<Transaction> _open = new List<Transaction>();
        private readonly List<string> _trace = new List<string>();
        private readonly List<string> _allCalls = new List<string>();
        private readonly List<Guid> _deliveries = new List<Guid>();
        private List<string> _lastCalls = new List<string>();
        private long _versions;
        private long _ids;
        private bool _inHook;

        public FakePlatform(DateTime now)
        {
            Now = now;
            PluginActive = true;
            KeyIndexActive = true;
            MetadataCache = new HostMetadataCache();
            _users[SystemUserId] = new FakeUser(SystemUserId);
        }

        /// <summary>The plug-in time. No test reads the clock of the machine.</summary>
        public DateTime Now { get; set; }

        /// <summary>False: no step is registered. A create stores the row as it was sent.</summary>
        public bool PluginActive { get; set; }

        /// <summary>Whether the index of the alternate key is built.</summary>
        public bool KeyIndexActive { get; set; }

        /// <summary>Makes every service call whose description matches fail.</summary>
        public Func<string, bool> FailWhen { get; set; }

        /// <summary>
        /// False: a query leaves the row version property of its rows empty. That the
        /// platform fills it for a query of several rows is documented nowhere.
        /// </summary>
        public bool DeliversRowVersions { get; set; } = true;

        /// <summary>False: a query delivers no `versionnumber` either, although it was asked for.</summary>
        public bool DeliversVersionNumbers { get; set; } = true;

        /// <summary>
        /// Which shared variables of a step that is still running the contexts below it
        /// see. False: the ones it holds at that moment. True: a copy from when the step
        /// began, so nothing the step itself has set. The platform documents neither
        /// (checklist 7.3), and every request has to work with both. What a step of an
        /// earlier stage has set is there in both.
        /// </summary>
        public bool SharedVariablesAreCopied { get; set; }

        /// <summary>
        /// True: the platform enters the default of a column nobody sent before the first
        /// step runs, so that the guard finds it in the row. Whether it does, or only later,
        /// is documented nowhere, and every request has to work with both.
        /// </summary>
        public bool EntersDefaultsBeforeTheGuard { get; set; }

        /// <summary>
        /// True: a call with several rows processes all of them before it stores the
        /// first. The contract assumes each row is stored before the next is processed
        /// (checklist 7.15); the switch shows what the limit is worth otherwise.
        /// </summary>
        public bool ProcessesAllRowsBeforeStoring { get; set; }

        /// <summary>
        /// Runs before a service call of the plug-in, with its description. A test runs a
        /// second request here to place it in the middle of the first. Calls made from
        /// inside the hook do not run it again.
        /// </summary>
        public Action<string> BeforeCall { get; set; }

        /// <summary>
        /// The accesses only the delivery of mentions has. They have a model of their own
        /// with the tests of the delivery; a test that needs them puts it here. Null: no
        /// request of this test gets that far.
        /// </summary>
        public IDeliveryPlatform Delivery { get; set; }

        /// <summary>
        /// The rows whose `ayonto_deliveryrequestedon` an update has written, in the order the
        /// updates were committed: for each of them the platform starts the step `delivery`.
        /// A create does not start it. <see cref="Deliver"/> runs it.
        /// </summary>
        public IReadOnlyList<Guid> DeliveriesRequested
        {
            get { return _deliveries; }
        }

        /// <summary>What the process remembers of the metadata between requests.</summary>
        public HostMetadataCache MetadataCache { get; set; }

        /// <summary>Every line the steps handed to the trace.</summary>
        public IReadOnlyList<string> Trace
        {
            get { return _trace; }
        }

        /// <summary>The service calls of the last call a user made, in order.</summary>
        public IReadOnlyList<string> LastCalls
        {
            get { return _lastCalls; }
        }

        public IReadOnlyList<string> AllCalls
        {
            get { return _allCalls; }
        }

        /// <summary>The rows of the tool table as they are committed.</summary>
        public IReadOnlyList<FakeRow> Rows
        {
            get
            {
                var rows = new List<FakeRow>(_committed.Values);
                rows.Sort((left, right) => string.CompareOrdinal(left.Key ?? string.Empty, right.Key ?? string.Empty));
                return rows;
            }
        }

        public void Advance(TimeSpan time)
        {
            Now = Now + time;
        }

        // ---- the model -------------------------------------------------------------------

        /// <summary>A user. With the role he may create, read and delete his own rows of the tool table; an administrator may also write.</summary>
        public FakeUser AddUser(Guid id, bool role = true, bool admin = false)
        {
            var user = new FakeUser(id);
            if (role)
            {
                user.Privileges.Add(CreatePrivilege);
                user.Privileges.Add(ReadPrivilege);
                user.Privileges.Add(DeletePrivilege);
            }

            if (admin)
            {
                user.Privileges.Add(WritePrivilege);
            }

            _users[id] = user;
            return user;
        }

        public FakeUser User(Guid id)
        {
            return _users[id];
        }

        /// <summary>The user is gone. Rows that name him stay.</summary>
        public void RemoveUser(Guid id)
        {
            _users.Remove(id);
        }

        public bool HasUser(Guid id)
        {
            return _users.ContainsKey(id);
        }

        public FakeHostTable AddTable(string name)
        {
            var table = new FakeHostTable(name);
            _tables[name] = table;
            return table;
        }

        public FakeHostTable Table(string name)
        {
            return _tables[name];
        }

        public bool HasTable(string name)
        {
            return _tables.ContainsKey(name);
        }

        public void RemoveTable(string name)
        {
            _tables.Remove(name);
        }

        /// <summary>
        /// Puts a row into the table without any step: the state before a test. `columns`
        /// are the columns beyond key, name, kind and schema version.
        /// </summary>
        public FakeRow AddRow(int kind, string key, Guid ownerAndCreator, RowValues columns, DateTime? createdOn = null)
        {
            RowValues values = columns == null ? new RowValues() : columns.Copy();
            values[TextColumns.Key] = key;
            values[TextColumns.Name] = key;
            values[TextColumns.Kind] = kind;
            values[TextColumns.SchemaVersion] = TextRules.SchemaVersion;
            var row = new FakeRow
            {
                Id = NextId(),
                Version = NextVersion(),
                OwnerId = ownerAndCreator,
                CreatedBy = ownerAndCreator,
                CreatedOn = createdOn ?? Now.AddHours(-1),
                Values = Stored(values),
            };
            _committed[row.Id] = row;
            return row;
        }

        /// <summary>Takes a row out of the state before a test, without any step.</summary>
        public void RemoveRow(Guid id)
        {
            _committed.Remove(id);
        }

        /// <summary>The committed row under a key, or null.</summary>
        public FakeRow RowByKey(string key)
        {
            foreach (FakeRow row in _committed.Values)
            {
                if (string.Equals(row.Key, key, StringComparison.Ordinal))
                {
                    return row;
                }
            }

            return null;
        }

        public FakeRow Row(Guid id)
        {
            FakeRow row;
            return _committed.TryGetValue(id, out row) ? row : null;
        }

        /// <summary>
        /// The row of this kind the running transaction has written and nobody else sees yet.
        /// For a look from `BeforeCall`.
        /// </summary>
        public FakeRow PendingRow(int kind)
        {
            foreach (FakeRow row in Current.Writes.Values)
            {
                if (row != null && row.Kind == kind)
                {
                    return row;
                }
            }

            return null;
        }

        /// <summary>
        /// Every committed row with its row version, in one text. Two that are equal mean
        /// that nothing was written in between: every write gives a row a new version.
        /// </summary>
        public string Fingerprint(Func<FakeRow, bool> only = null)
        {
            var lines = new List<string>();
            foreach (FakeRow row in _committed.Values)
            {
                if (only == null || only(row))
                {
                    lines.Add(row.Id.ToString("D") + " " + row.Version + " " + row.Key);
                }
            }

            lines.Sort(StringComparer.Ordinal);
            return string.Join("\n", lines);
        }

        // ---- what a user can do: the calls of a client -----------------------------------

        public Guid Create(Guid userId, RowValues row, Guid? initiatedBy = null)
        {
            return CreateMany(userId, new[] { row }, initiatedBy)[0];
        }

        /// <summary>
        /// Several rows in one call and one transaction. The guard runs for all of them
        /// before the first is stored, as the platform runs the validation stage of a set
        /// of creates; then each row is processed and stored in turn.
        /// </summary>
        public IReadOnlyList<Guid> CreateMany(Guid userId, IReadOnlyList<RowValues> rows, Guid? initiatedBy = null)
        {
            Guid initiator = initiatedBy ?? userId;
            return InTransaction(initiator, transaction =>
            {
                var targets = new List<RowValues>();
                var contexts = new List<OperationContext>();
                foreach (RowValues row in rows)
                {
                    RowValues target = row.Copy();
                    EnterDefaults(target);
                    var context = new OperationContext();
                    targets.Add(target);
                    contexts.Add(context);
                    if (PluginActive)
                    {
                        // Stage 10 runs before the platform checks any privilege.
                        RunStep(transaction, context, CreateMessage, 10, userId, initiator, false, call =>
                        {
                            call.Target = target;
                            call.TargetId = target[TextColumns.PrimaryId] as Guid?;
                        });
                    }
                }

                RequirePrivilege(userId, CreatePrivilege);

                var ids = new List<Guid>();
                Action<int> process = index =>
                {
                    RowValues target = targets[index];
                    if (PluginActive)
                    {
                        AddSystemAttributes(target, userId);
                        int writesBefore = transaction.ServiceWrites.Count;
                        RunStep(
                            transaction,
                            new OperationContext(),
                            CreateMessage,
                            20,
                            userId,
                            initiator,
                            false,
                            call =>
                            {
                                call.Target = target;
                                call.TargetId = target[TextColumns.PrimaryId] as Guid?;
                            },
                            contexts[index]);
                        CheckWriteOrder(transaction.ServiceWrites, writesBefore);
                    }
                };
                Action<int> store = index =>
                {
                    string problem;
                    FakeRow stored = Insert(transaction, userId, targets[index], out problem);
                    if (stored == null)
                    {
                        throw new FakeFault(problem);
                    }

                    ids.Add(stored.Id);
                };

                for (int index = 0; index < targets.Count; index++)
                {
                    process(index);
                    if (!ProcessesAllRowsBeforeStoring)
                    {
                        store(index);
                    }
                }

                for (int index = 0; ProcessesAllRowsBeforeStoring && index < targets.Count; index++)
                {
                    store(index);
                }

                return ids;
            });
        }

        /// <summary>
        /// Reads one row as a user. The platform delivers it only to its owner or to
        /// somebody it is shared with; then the result step runs on what is delivered.
        /// No column named means all columns.
        /// </summary>
        public RowValues Retrieve(Guid userId, Guid id, params string[] columns)
        {
            return RetrieveAs(userId, userId, id, columns);
        }

        /// <summary>The same read in a call somebody else started in the name of that user.</summary>
        public RowValues RetrieveInTheNameOf(Guid userId, Guid initiatedBy, Guid id, params string[] columns)
        {
            return RetrieveAs(userId, initiatedBy, id, columns);
        }

        private RowValues RetrieveAs(Guid userId, Guid initiator, Guid id, string[] columns)
        {
            return InTransaction(initiator, transaction =>
            {
                RequirePrivilege(userId, ReadPrivilege);
                FakeRow row = Find(transaction, id);
                if (row == null || (row.OwnerId != userId && !row.SharedWith.Contains(userId)))
                {
                    throw new FakeFault("the row does not exist or the user may not read it");
                }

                var delivered = new RowValues();
                delivered[TextColumns.PrimaryId] = row.Id;
                foreach (string name in row.Values.Names)
                {
                    if (columns == null || columns.Length == 0 || Array.IndexOf(columns, name) >= 0)
                    {
                        delivered[name] = row.Values[name];
                    }
                }

                if (PluginActive)
                {
                    RunStep(transaction, new OperationContext(), RetrieveMessage, 40, userId, initiator, false, call =>
                    {
                        call.Delivered = delivered;
                        call.DeliveredId = row.Id;
                        call.RequestedColumns = columns == null || columns.Length == 0 ? null : columns;
                    });
                }

                return delivered;
            });
        }

        public void Update(Guid userId, Guid id, RowValues changes, Guid? initiatedBy = null)
        {
            InTransaction(initiatedBy ?? userId, transaction =>
            {
                RowValues target = changes.Copy();
                if (PluginActive)
                {
                    RunStep(transaction, new OperationContext(), UpdateMessage, 10, userId, initiatedBy ?? userId, false, call =>
                    {
                        call.Target = target;
                        call.TargetId = id;
                    });
                }

                RequirePrivilege(userId, WritePrivilege);
                FakeRow row = Find(transaction, id);
                if (row == null || (row.OwnerId != userId && !row.SharedWith.Contains(userId)))
                {
                    throw new FakeFault("the row does not exist or the user may not change it");
                }

                Change(transaction, row, target);
                return true;
            });
        }

        /// <summary>Assigning a row is an update of its owner, and runs the same step.</summary>
        public void Assign(Guid userId, Guid id, Guid newOwner)
        {
            Update(userId, id, new RowValues().Set(TextColumns.Owner, new RowRef("systemuser", newOwner)));
        }

        public void Delete(Guid userId, Guid id, Guid? initiatedBy = null)
        {
            DeleteAs(userId, initiatedBy ?? userId, id, null);
        }

        /// <summary>Deletes the row a client names by its alternate key.</summary>
        public void DeleteByKey(Guid userId, string key)
        {
            DeleteAs(userId, userId, null, key);
        }

        /// <summary>Asks the platform to take a deleted row back out of the recycle bin.</summary>
        public void Restore(Guid userId, Guid id, Guid? initiatedBy = null)
        {
            InTransaction(initiatedBy ?? userId, transaction =>
            {
                if (PluginActive)
                {
                    RunStep(transaction, new OperationContext(), RestoreMessage, 10, userId, initiatedBy ?? userId, false, call =>
                    {
                        call.TargetId = id;
                    });
                }

                FakeRow deleted;
                if (!_bin.TryGetValue(id, out deleted))
                {
                    throw new FakeFault("no such row in the recycle bin");
                }

                FakeRow restored = deleted.Clone();
                restored.Version = NextVersion();
                transaction.Writes[id] = restored;
                return true;
            });
        }

        /// <summary>Shares a row with a user. A share is how somebody who planted a row could keep a hold on it.</summary>
        public void Share(Guid rowId, Guid withUser)
        {
            _committed[rowId].SharedWith.Add(withUser);
        }

        /// <summary>Whether the platform would deliver the row to the user.</summary>
        public bool CanRead(Guid userId, Guid rowId)
        {
            FakeRow row;
            return _committed.TryGetValue(rowId, out row) && (row.OwnerId == userId || row.SharedWith.Contains(userId));
        }

        /// <summary>
        /// Runs the plug-in for one step with a context a test builds itself: what the
        /// platform would hand over for a registration, or what foreign logic could
        /// present. The call is a transaction like any other, unless the step is asynchronous:
        /// that one runs after the transaction that started it, and in none of its own.
        /// </summary>
        public StepReport Step(StepCall call)
        {
            bool asynchronous = call.Mode == StepSpec.AsynchronousMode;
            return InTransaction(call.InitiatingUserId, asynchronous, transaction =>
            {
                var context = new OperationContext { IsRunning = true };
                call.MarkOwnWrites = () => context.MarksOwnWrites = true;
                call.ElapsedMilliseconds = Watch();
                transaction.Contexts.Add(context);
                try
                {
                    StepReport report = TextRequestSteps.Run(call, Services(), Now);
                    _trace.Add(report.TraceLine(0));
                    return report;
                }
                catch (TextProtocolException refused)
                {
                    _trace.Add(refused.TraceLine(0));
                    throw;
                }
                finally
                {
                    transaction.Contexts.Remove(context);
                }
            });
        }

        /// <summary>
        /// Runs the step `delivery` for a mention, as the platform does some time after the
        /// update that asked for it. A service call that fails loses nothing but itself: what
        /// the step has written before stays.
        /// </summary>
        public StepReport Deliver(Guid rowId)
        {
            FakeRow row = Row(rowId);
            StepCall call = Call(UpdateMessage, 40, SystemUserId);
            call.Mode = StepSpec.AsynchronousMode;
            call.TargetId = rowId;
            call.Target = new RowValues().Set(
                TextColumns.DeliveryRequestedOn,
                row == null ? Now : row.Values.Time(TextColumns.DeliveryRequestedOn));
            return Step(call);
        }

        /// <summary>
        /// For the model of <see cref="Delivery"/>: announces a service call before it does
        /// anything, as the four accesses here do. The call is written down, `BeforeCall` runs,
        /// and `FailWhen` lets it fail.
        /// </summary>
        public void ServiceCall(string description)
        {
            Service(description);
        }

        /// <summary>For the same model: the error of a service call that fails by itself. The caller throws it.</summary>
        public Exception ServiceFault(string message)
        {
            return Lost(Current, new FakeFault(message));
        }

        /// <summary>
        /// Runs code against the four accesses the way a step of the plug-in has them:
        /// inside one call of a user, as SYSTEM, with the marker for own writes set. It
        /// is for the tests of the model itself.
        /// </summary>
        public T AsPlugin<T>(Guid initiator, Func<TextServices, T> work)
        {
            return InTransaction(initiator, transaction =>
            {
                var context = new OperationContext { MarksOwnWrites = true };
                transaction.Contexts.Add(context);
                try
                {
                    return work(Services());
                }
                finally
                {
                    transaction.Contexts.Remove(context);
                }
            });
        }

        /// <summary>A step context as the platform fills it for the tool table.</summary>
        public static StepCall Call(string message, int stage, Guid userId)
        {
            return new StepCall
            {
                Message = message,
                Stage = stage,
                Mode = StepSpec.SynchronousMode,
                Table = TextColumns.Table,
                UserId = userId,
                InitiatingUserId = userId,
                Ancestors = new AncestorStep[0],
            };
        }

        /// <summary>The time a step takes is the time a test lets pass while it runs (<see cref="Advance"/>).</summary>
        private Func<long> Watch()
        {
            DateTime begun = Now;
            return () => (long)(Now - begun).TotalMilliseconds;
        }

        private TextServices Services()
        {
            return new TextServices(
                new RowsPort(this),
                new HostsPort(this),
                new RightsPort(this),
                new HostMetadata(new MetadataPort(this), MetadataCache),
                Delivery,
                SystemUserId);
        }

        private void DeleteAs(Guid userId, Guid initiator, Guid? id, string key)
        {
            InTransaction(initiator, transaction =>
            {
                if (PluginActive)
                {
                    RunStep(transaction, new OperationContext(), DeleteMessage, 10, userId, initiator, false, call =>
                    {
                        call.TargetId = id;
                        call.TargetKey = key;
                    });
                }

                RequirePrivilege(userId, DeletePrivilege);
                FakeRow row = id.HasValue ? Find(transaction, id.Value) : FindByKey(transaction, key);
                if (row == null || (row.OwnerId != userId && !row.SharedWith.Contains(userId)))
                {
                    throw new FakeFault("the row does not exist or the user may not delete it");
                }

                transaction.Writes[row.Id] = null;
                return true;
            });
        }

        // ---- transactions -----------------------------------------------------------------

        /// <summary>The context of one step, with the one shared variable the plug-in uses.</summary>
        private sealed class OperationContext
        {
            public bool MarksOwnWrites { get; set; }

            /// <summary>The step has not returned yet.</summary>
            public bool IsRunning { get; set; }
        }

        private sealed class ServiceWrite
        {
            public Guid RowId { get; set; }

            public string Kind { get; set; }

            public string Key { get; set; }
        }

        private sealed class Transaction
        {
            // A row this transaction wrote; null stands for a row it deleted.
            public readonly Dictionary<Guid, FakeRow> Writes = new Dictionary<Guid, FakeRow>();
            public readonly List<OperationContext> Contexts = new List<OperationContext>();
            public readonly List<string> Calls = new List<string>();
            public readonly List<ServiceWrite> ServiceWrites = new List<ServiceWrite>();

            // The rows whose update starts the step `delivery` once this is committed.
            public readonly List<Guid> Deliveries = new List<Guid>();

            public bool Doomed { get; private set; }

            /// <summary>
            /// The call of an asynchronous step. It is no transaction: every write stands at
            /// once, and a service call that fails takes nothing else with it.
            /// </summary>
            public bool Asynchronous { get; set; }

            public void Lose()
            {
                Doomed = !Asynchronous;
            }
        }

        private T InTransaction<T>(Guid initiator, Func<Transaction, T> body)
        {
            return InTransaction(initiator, false, body);
        }

        private T InTransaction<T>(Guid initiator, bool asynchronous, Func<Transaction, T> body)
        {
            var transaction = new Transaction { Asynchronous = asynchronous };
            _open.Add(transaction);
            _initiators[transaction] = initiator;
            try
            {
                T result = body(transaction);
                if (transaction.Doomed)
                {
                    // The code under test swallowed a failed service call. The platform does not.
                    throw new FakeFault("the transaction was lost by a service call that failed");
                }

                Commit(transaction);
                return result;
            }
            catch (TextProtocolException refused)
            {
                throw new FakeRequestError(
                    "An error occurred in a plug-in: " + refused.Message + " [platform] ISV code aborted the operation.",
                    refused);
            }
            catch (FakeFault fault)
            {
                throw new FakeRequestError("The platform refused the call. [platform] " + fault.Message, fault);
            }
            finally
            {
                _open.Remove(transaction);
                _initiators.Remove(transaction);
                _lastCalls = transaction.Calls;
            }
        }

        private void Commit(Transaction transaction)
        {
            foreach (KeyValuePair<Guid, FakeRow> write in transaction.Writes)
            {
                if (write.Value == null)
                {
                    FakeRow deleted;
                    if (_committed.TryGetValue(write.Key, out deleted))
                    {
                        _bin[write.Key] = deleted;
                        _committed.Remove(write.Key);
                    }
                }
                else
                {
                    _committed[write.Key] = write.Value;
                }
            }

            _deliveries.AddRange(transaction.Deliveries);
            transaction.Writes.Clear();
            transaction.Deliveries.Clear();
        }

        /// <summary>After every write of the plug-in: outside of a transaction it stands at once.</summary>
        private void Written(Transaction transaction)
        {
            if (transaction.Asynchronous)
            {
                Commit(transaction);
            }
        }

        private Transaction Current
        {
            get
            {
                if (_open.Count == 0)
                {
                    throw new InvalidOperationException("a service call outside of any call of a user");
                }

                return _open[_open.Count - 1];
            }
        }

        private IEnumerable<FakeRow> Visible(Transaction transaction)
        {
            foreach (KeyValuePair<Guid, FakeRow> committed in _committed)
            {
                if (!transaction.Writes.ContainsKey(committed.Key))
                {
                    yield return committed.Value;
                }
            }

            foreach (KeyValuePair<Guid, FakeRow> written in transaction.Writes)
            {
                if (written.Value != null)
                {
                    yield return written.Value;
                }
            }
        }

        private FakeRow Find(Transaction transaction, Guid id)
        {
            FakeRow row;
            if (transaction.Writes.TryGetValue(id, out row))
            {
                return row;
            }

            return _committed.TryGetValue(id, out row) ? row : null;
        }

        private FakeRow FindByKey(Transaction transaction, string key)
        {
            foreach (FakeRow row in Visible(transaction))
            {
                if (SameKey(row.Key, key))
                {
                    return row;
                }
            }

            return null;
        }

        /// <summary>
        /// A write to a row another open transaction has written would wait for that
        /// transaction to end. One thread cannot play both, so the test is wrong.
        /// </summary>
        private void MustNotWait(Transaction transaction, Guid? id, string key)
        {
            foreach (Transaction other in _open)
            {
                if (ReferenceEquals(other, transaction))
                {
                    continue;
                }

                bool waits = id.HasValue && other.Writes.ContainsKey(id.Value);
                if (!waits && key != null)
                {
                    foreach (FakeRow written in other.Writes.Values)
                    {
                        waits |= written != null && SameKey(written.Key, key);
                    }
                }

                if (waits)
                {
                    throw new InvalidOperationException(
                        "the test interleaves two requests at a row one of them holds; the second would wait");
                }
            }
        }

        // The index of the alternate key compares as the database does: without regard to case.
        private static bool SameKey(string left, string right)
        {
            return left != null && right != null && string.Equals(left, right, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// The order of the keys, without regard to case as well. Among keys the plug-in
        /// writes it is the order of the characters.
        /// </summary>
        private static int CompareKeys(string left, string right)
        {
            return string.CompareOrdinal(Folded(left), Folded(right));
        }

        private static string Folded(string key)
        {
            var folded = new System.Text.StringBuilder();
            foreach (char unit in key ?? string.Empty)
            {
                folded.Append(char.ToLowerInvariant(unit));
            }

            return folded.ToString();
        }

        private Guid NextId()
        {
            _ids++;
            return new Guid("5e000000-0000-4000-8000-" + _ids.ToString("x12", CultureInfo.InvariantCulture));
        }

        private string NextVersion()
        {
            _versions++;
            return _versions.ToString(CultureInfo.InvariantCulture);
        }

        private static RowValues Stored(RowValues values)
        {
            var stored = new RowValues();
            foreach (string name in values.Names)
            {
                if (values[name] != null
                    && !SystemAttributes.Contains(name)
                    && !string.Equals(name, TextColumns.PrimaryId, StringComparison.Ordinal))
                {
                    stored[name] = values[name];
                }
            }

            return stored;
        }

        /// <summary>The one column of the table with a default of its own: a yes/no column cannot be without one.</summary>
        private void EnterDefaults(RowValues target)
        {
            if (EntersDefaultsBeforeTheGuard && !target.Contains(TextColumns.EpisodeOpen))
            {
                target[TextColumns.EpisodeOpen] = false;
            }
        }

        private static void AddSystemAttributes(RowValues target, Guid userId)
        {
            var user = new RowRef("systemuser", userId);
            if (!target.Has(TextColumns.Owner))
            {
                target[TextColumns.Owner] = user;
            }

            target["statecode"] = 0;
            target["statuscode"] = 1;
            target["createdby"] = user;
            target["modifiedby"] = user;
            target["owningbusinessunit"] = new RowRef("businessunit", new Guid("b0000000-0000-4000-8000-00000000000b"));
        }

        private FakeRow Insert(Transaction transaction, Guid userId, RowValues values, out string problem)
        {
            problem = null;
            foreach (string name in values.Names)
            {
                if (Contract.Column(name) == null && !SystemAttributes.Contains(name))
                {
                    problem = "the table has no such attribute";
                    return null;
                }
            }

            object named = values[TextColumns.PrimaryId];
            Guid id = named is Guid && (Guid)named != Guid.Empty ? (Guid)named : NextId();
            string key = values.Text(TextColumns.Key);
            MustNotWait(transaction, id, key);
            if (Find(transaction, id) != null)
            {
                problem = "a row with this id exists";
                return null;
            }

            if (key != null && FindByKey(transaction, key) != null)
            {
                problem = "a row with this key exists";
                return null;
            }

            var owner = values[TextColumns.Owner] as RowRef;
            var row = new FakeRow
            {
                Id = id,
                Version = NextVersion(),
                OwnerId = owner == null ? userId : owner.Id,
                CreatedBy = userId,
                CreatedOn = Now,
                Values = Stored(values),
            };
            transaction.Writes[id] = row;
            return row;
        }

        private void Change(Transaction transaction, FakeRow row, RowValues changes)
        {
            FakeRow changed = row.Clone();
            foreach (string name in changes.Names)
            {
                object value = changes[name];
                if (string.Equals(name, TextColumns.Owner, StringComparison.Ordinal))
                {
                    var owner = value as RowRef;
                    changed.OwnerId = owner == null ? changed.OwnerId : owner.Id;
                }
                else if (value == null)
                {
                    changed.Values.Remove(name);
                }
                else
                {
                    changed.Values[name] = value;
                }
            }

            changed.Version = NextVersion();
            transaction.Writes[row.Id] = changed;
            if (changes.Contains(TextColumns.DeliveryRequestedOn))
            {
                transaction.Deliveries.Add(row.Id);
            }
        }

        private void RequirePrivilege(Guid userId, string privilege)
        {
            FakeUser user;
            if (userId == SystemUserId)
            {
                return;
            }

            if (!_users.TryGetValue(userId, out user) || !user.Active || !user.Privileges.Contains(privilege))
            {
                throw new FakeFault("the user lacks a privilege on the table");
            }
        }

        // ---- the pipeline -----------------------------------------------------------------

        private void RunStep(
            Transaction transaction,
            OperationContext context,
            string message,
            int stage,
            Guid userId,
            Guid initiatingUserId,
            bool nested,
            Action<StepCall> fill,
            OperationContext guard = null)
        {
            // Of a create, the context of the validation stage is the parent of the one of
            // the stages after it, and stays there while they run.
            // https://learn.microsoft.com/power-apps/developer/data-platform/understand-the-data-context#shared-variables
            if (guard != null)
            {
                transaction.Contexts.Add(guard);
            }

            // The contexts above this step, the nearest first.
            var ancestors = new List<AncestorStep>();
            for (int index = transaction.Contexts.Count - 1; index >= 0; index--)
            {
                OperationContext above = transaction.Contexts[index];
                bool shows = above.MarksOwnWrites && !(above.IsRunning && SharedVariablesAreCopied);
                ancestors.Add(new AncestorStep(TextColumns.Table, shows));
            }

            var call = new StepCall
            {
                Message = message,
                Stage = stage,
                Mode = StepSpec.SynchronousMode,
                Table = TextColumns.Table,
                UserId = userId,
                InitiatingUserId = initiatingUserId,
                Ancestors = ancestors,
                MarkOwnWrites = () => context.MarksOwnWrites = true,
                ElapsedMilliseconds = Watch(),
            };
            fill(call);

            context.IsRunning = true;
            transaction.Contexts.Add(context);
            try
            {
                StepReport report = TextRequestSteps.Run(call, Services(), Now);
                _trace.Add(report.TraceLine(0));
            }
            catch (TextProtocolException refused)
            {
                _trace.Add(refused.TraceLine(0));
                if (nested)
                {
                    // A step that refuses a write of the plug-in itself reaches the plug-in
                    // as a failed service call.
                    transaction.Lose();
                    throw new FakeFault("a step refused a write the plug-in made: " + refused.Code, refused);
                }

                throw;
            }
            finally
            {
                context.IsRunning = false;
                transaction.Contexts.Remove(context);
                transaction.Contexts.Remove(guard);
            }
        }

        /// <summary>
        /// The writes of one processing step have to come in the order of the contract
        /// (§6.10): by row kind, then by key range, then by key. A second write to a row
        /// the step already holds needs no place in that order.
        /// </summary>
        private static void CheckWriteOrder(List<ServiceWrite> writes, int from)
        {
            var seen = new HashSet<Guid>();
            ServiceWrite last = null;
            for (int index = from; index < writes.Count; index++)
            {
                ServiceWrite write = writes[index];
                if (!seen.Add(write.RowId))
                {
                    continue;
                }

                if (last != null && Order(last, write) > 0)
                {
                    throw new InvalidOperationException(
                        "writes out of the order of the contract: " + last.Kind + " " + last.Key
                        + " before " + write.Kind + " " + write.Key);
                }

                last = write;
            }
        }

        private static int Order(ServiceWrite left, ServiceWrite right)
        {
            int byKind = Rank(left.Kind).CompareTo(Rank(right.Kind));
            if (byKind != 0)
            {
                return byKind;
            }

            int byRange = string.CompareOrdinal(Range(left.Key), Range(right.Key));
            return byRange != 0 ? byRange : string.CompareOrdinal(left.Key, right.Key);
        }

        private static int Rank(string kind)
        {
            for (int index = 0; index < TextRules.WriteOrder.Count; index++)
            {
                if (string.Equals(TextRules.WriteOrder[index], kind, StringComparison.Ordinal))
                {
                    return index;
                }
            }

            return int.MaxValue;
        }

        private static string Range(string key)
        {
            int bar = key == null ? -1 : key.IndexOf('|');
            return bar < 0 ? string.Empty : key.Substring(0, bar);
        }

        public static string KindName(int? kind)
        {
            foreach (KeyValuePair<string, int> known in RowKinds.All)
            {
                if (known.Value == kind)
                {
                    return known.Key;
                }
            }

            return "unknown";
        }

        // ---- service calls ----------------------------------------------------------------

        /// <summary>Every service call of the plug-in comes through here before it does anything.</summary>
        private Transaction Service(string description)
        {
            Transaction transaction = Current;
            transaction.Calls.Add(description);
            _allCalls.Add(description);
            if (transaction.Doomed)
            {
                throw new FakeFault("the transaction is lost; no further service call can succeed");
            }

            Action<string> hook = BeforeCall;
            if (hook != null && !_inHook)
            {
                _inHook = true;
                try
                {
                    hook(description);
                }
                finally
                {
                    _inHook = false;
                }
            }

            Func<string, bool> fails = FailWhen;
            if (fails != null && fails(description))
            {
                transaction.Lose();
                throw new FakeFault("the service call failed: " + description);
            }

            return transaction;
        }

        private static Exception Lost(Transaction transaction, Exception failure)
        {
            transaction.Lose();
            return failure;
        }

        private FakeUser KnownUser(Transaction transaction, Guid id)
        {
            FakeUser user;
            if (!_users.TryGetValue(id, out user))
            {
                throw Lost(transaction, new FakeFault("no such user"));
            }

            return user;
        }
    }
}
