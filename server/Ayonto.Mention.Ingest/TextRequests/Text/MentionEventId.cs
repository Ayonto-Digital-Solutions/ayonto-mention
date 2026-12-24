using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The id of a mention (contract §10): a UUID of version 5 over what the mention is.
    /// The same mention always gets the same id, whoever asks for it and however often.
    /// </summary>
    public static class MentionEventId
    {
        public const string Namespace = "9fe1f7c1-91b1-45d9-b167-85fe3e333fa4";

        /// <summary>The version of the procedure, not of the row: it is a part of the name.</summary>
        private const string NameBeginning = "ayonto_text|1|";

        public static string Create(string table, string recordId, string field, string recipientUserId, int episode)
        {
            return Version5(
                new Guid(Namespace),
                NameBeginning + table + "|" + recordId + "|" + field + "|" + recipientUserId + "|"
                    + episode.ToString(CultureInfo.InvariantCulture));
        }

        /// <summary>
        /// RFC 4122, section 4.3. SHA-1 is what the version prescribes; the id is a name and
        /// protects nothing.
        /// </summary>
        private static string Version5(Guid space, string name)
        {
            byte[] spaceBytes = InNetworkOrder(space.ToByteArray());
            byte[] nameBytes = Encoding.UTF8.GetBytes(name);
            var input = new byte[spaceBytes.Length + nameBytes.Length];
            Buffer.BlockCopy(spaceBytes, 0, input, 0, spaceBytes.Length);
            Buffer.BlockCopy(nameBytes, 0, input, spaceBytes.Length, nameBytes.Length);

            byte[] hash;
            using (SHA1 sha = SHA1.Create())
            {
                hash = sha.ComputeHash(input);
            }

            var id = new byte[16];
            Buffer.BlockCopy(hash, 0, id, 0, id.Length);
            id[6] = (byte)((id[6] & 0x0F) | 0x50);
            id[8] = (byte)((id[8] & 0x3F) | 0x80);
            return TextKeys.IdText(new Guid(InNetworkOrder(id)));
        }

        /// <summary>A Guid keeps its first three groups with the lowest byte first; the RFC wants the highest first.</summary>
        private static byte[] InNetworkOrder(byte[] id)
        {
            var turned = (byte[])id.Clone();
            Array.Reverse(turned, 0, 4);
            Array.Reverse(turned, 4, 2);
            Array.Reverse(turned, 6, 2);
            return turned;
        }
    }
}
