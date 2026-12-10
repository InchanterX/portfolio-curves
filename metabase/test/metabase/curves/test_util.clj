(ns metabase.curves.test-util
  "Shared helpers for curves tests."
  (:import
   (java.io ByteArrayInputStream)
   (org.apache.avro.generic GenericData$Record)
   (org.apache.parquet.avro AvroParquetReader)
   (org.apache.parquet.io DelegatingSeekableInputStream InputFile SeekableInputStream)))

(set! *warn-on-reflection* true)

(defn- ->seekable-input-stream
  ^SeekableInputStream [^bytes bytes]
  (let [in (ByteArrayInputStream. bytes)]
    (.mark in 0)
    (proxy [DelegatingSeekableInputStream] [in]
      (getPos [] (- (alength bytes) (.available in)))
      (seek [p]
        (.reset in)
        (.skip in (long p))))))

(defn- ->input-file
  ^InputFile [^bytes bytes]
  (reify InputFile
    (getLength [_] (alength bytes))
    (newStream [_] (->seekable-input-stream bytes))))

(defn parquet-bytes->rows
  "Read rows back from a Parquet file produced by `metabase.curves.parquet/rows->parquet-bytes`."
  [^bytes bytes]
  (with-open [reader (.build (AvroParquetReader/builder (->input-file bytes)))]
    (loop [rows []]
      (if-let [record (.read reader)]
        (recur (conj rows
                     {:bucket_id     (.get ^GenericData$Record record "bucket_id")
                      :tenor_years   (.get ^GenericData$Record record "tenor_years")
                      :scenario_code (str (.get ^GenericData$Record record "scenario_code"))
                      :df            (.get ^GenericData$Record record "df")}))
        rows))))
