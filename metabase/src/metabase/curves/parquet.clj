(ns metabase.curves.parquet
  "Encode curve export rows as a Parquet file."
  (:import
   (java.io ByteArrayInputStream ByteArrayOutputStream)
   (org.apache.avro Schema$Parser)
   (org.apache.avro.generic GenericData$Record)
   (org.apache.hadoop.conf Configuration)
   (org.apache.parquet.avro AvroParquetReader AvroParquetWriter)
   (org.apache.parquet.hadoop.metadata CompressionCodecName)
   (org.apache.parquet.io DelegatingSeekableInputStream InputFile OutputFile PositionOutputStream)))

(set! *warn-on-reflection* true)

(def ^:private row-schema
  "Avro schema mirroring the external curves contract: int32 bucket_id, float32 tenor_years, string scenario_code,
  float64 df."
  (.parse (Schema$Parser.)
          (str "{\"type\":\"record\",\"name\":\"CurveRow\",\"fields\":["
               "{\"name\":\"bucket_id\",\"type\":\"int\"},"
               "{\"name\":\"tenor_years\",\"type\":\"float\"},"
               "{\"name\":\"scenario_code\",\"type\":\"string\"},"
               "{\"name\":\"df\",\"type\":\"double\"}]}")))

(deftype ^:private ByteArrayPositionOutputStream [^ByteArrayOutputStream out]
  PositionOutputStream
  (getPos [_] (.size out))
  (write [_ ^int b] (.write out b))
  (write [_ ^bytes b] (.write out b))
  (write [_ ^bytes b ^int off ^int len] (.write out b off len))
  (close [_])
  (flush [_]))

(defn- ->output-file
  ^OutputFile [^ByteArrayOutputStream out]
  (reify OutputFile
    (create [_ _] (ByteArrayPositionOutputStream. out))
    (createOrOverwrite [_ _] (ByteArrayPositionOutputStream. out))
    (supportsBlockSize [_] false)
    (defaultBlockSize [_] 0)))

(defn rows->parquet-bytes
  "Encode `rows` (maps with :bucket_id :tenor_years :scenario_code :df) as a Snappy-compressed Parquet file and
  return its bytes."
  ^bytes [rows]
  (let [out (ByteArrayOutputStream.)]
    (with-open [writer (-> (AvroParquetWriter/builder (->output-file out))
                           (.withSchema row-schema)
                           (.withConf (Configuration.))
                           (.withCompressionCodec CompressionCodecName/SNAPPY)
                           (.build))]
      (doseq [{:keys [bucket_id tenor_years scenario_code df]} rows]
        (let [record (GenericData$Record. row-schema)]
          (.put record "bucket_id" (int bucket_id))
          (.put record "tenor_years" (float tenor_years))
          (.put record "scenario_code" (str scenario_code))
          (.put record "df" (double df))
          (.write writer record))))
    (.toByteArray out)))

(defn- ->input-file
  ^InputFile [^bytes bytes]
  (reify InputFile
    (getLength [_] (alength bytes))
    (newStream [_] (DelegatingSeekableInputStream/wrap (ByteArrayInputStream. bytes)))))

(defn parquet-bytes->rows
  "Read rows back from a Parquet file produced by [[rows->parquet-bytes]]. Test and dev helper."
  [^bytes bytes]
  (with-open [reader (.build (AvroParquetReader/builder (->input-file bytes)))]
    (loop [rows []]
      (if-let [record (.read reader)]
        (recur (conj rows
                     {:bucket_id     (.get ^GenericData$Record record "bucket_id")
                      :tenor_years   (.get ^GenericData$Record record "tenor_years")
                      :scenario_code (.get ^GenericData$Record record "scenario_code")
                      :df            (.get ^GenericData$Record record "df")}))
        rows))))
