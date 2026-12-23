using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The files the tests hold the plug-in against: the contract, the shared scenarios
    /// and the hash vectors. They are embedded, so a test does not depend on where it is
    /// run from, and they are read where they lie in the repository: there is no copy.
    /// </summary>
    internal static class TestData
    {
        private const string DataPrefix = "TextData.";
        private const string SourcePrefix = "IngestSource.";

        private static readonly Lazy<TestJson> ContractFile = new Lazy<TestJson>(() => Json("ayonto_text.contract.json"));
        private static readonly Lazy<TestJson> ScenarioFile = new Lazy<TestJson>(() => Json("text-protocol.json"));
        private static readonly Lazy<TestJson> HashFile = new Lazy<TestJson>(() => Json("plain-text-hash.json"));

        public static TestJson Contract
        {
            get { return ContractFile.Value; }
        }

        public static TestJson Scenarios
        {
            get { return ScenarioFile.Value; }
        }

        public static TestJson HashVectors
        {
            get { return HashFile.Value; }
        }

        /// <summary>The sources of the plug-in assembly, by file name.</summary>
        public static Dictionary<string, string> IngestSources()
        {
            var sources = new Dictionary<string, string>(StringComparer.Ordinal);
            Assembly assembly = typeof(TestData).Assembly;
            foreach (string resource in assembly.GetManifestResourceNames())
            {
                if (resource.StartsWith(SourcePrefix, StringComparison.Ordinal))
                {
                    sources.Add(resource.Substring(SourcePrefix.Length), Read(assembly, resource));
                }
            }

            return sources;
        }

        private static TestJson Json(string name)
        {
            return TestJson.Parse(Read(typeof(TestData).Assembly, DataPrefix + name));
        }

        private static string Read(Assembly assembly, string resource)
        {
            using (Stream stream = assembly.GetManifestResourceStream(resource))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("the test assembly does not embed " + resource);
                }

                using (var reader = new StreamReader(stream))
                {
                    return reader.ReadToEnd();
                }
            }
        }
    }
}
