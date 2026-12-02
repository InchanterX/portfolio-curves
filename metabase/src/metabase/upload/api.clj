(ns metabase.upload.api
  (:require
   [clojure.data.csv :as csv]
   [clojure.java.io :as io]
   [clojure.string :as str]
   [metabase.api.macros :as api.macros]
   [metabase.upload.impl :as upload]
   [metabase.upload.settings :as upload.settings]
   [metabase.util.i18n :refer [tru]]
   [metabase.util.malli.schema :as ms])
  (:import
   (java.io File)
   (java.util.zip ZipFile ZipEntry)
   (org.apache.poi.ss.usermodel Cell CellType DateUtil Row Sheet WorkbookFactory)
   (org.apache.poi.xssf.usermodel XSSFWorkbook)))

(set! *warn-on-reflection* true)

(defn- invalid-spreadsheet [message]
  (throw (ex-info message {:status-code 422})))

(defn- check-workbook-size [^File file]
  (when (> (.length file) (* 5 1024 1024))
    (invalid-spreadsheet (tru "Excel files must be at most 5 MB.")))
  (with-open [archive (ZipFile. file)]
    (let [entries (enumeration-seq (.entries archive))]
      (when (or (> (.size archive) 500)
                (some #(neg? (.getSize ^ZipEntry %)) entries)
                (> (reduce + (map #(.getSize ^ZipEntry %) entries)) (* 25 1024 1024)))
        (invalid-spreadsheet (tru "The Excel workbook is too large."))))))

(defn- cell-value [^Cell cell]
  (cond
    (nil? cell) ""
    (= (.getCellType cell) CellType/BLANK) ""
    (= (.getCellType cell) CellType/STRING) (.getStringCellValue cell)
    (= (.getCellType cell) CellType/BOOLEAN) (str (.getBooleanCellValue cell))
    (= (.getCellType cell) CellType/NUMERIC)
    (if (DateUtil/isCellDateFormatted cell)
      (str (.getLocalDateTimeCellValue cell))
      (str (.getNumericCellValue cell)))
    :else (invalid-spreadsheet (tru "Excel cells must contain values, not formulas or errors."))))

(defn- spreadsheet-row [^Row row column-count]
  (when (and row (> (.getLastCellNum row) column-count))
    (invalid-spreadsheet (tru "Every row must fit the header columns.")))
  (mapv #(cell-value (when row (.getCell row (int %)))) (range column-count)))

(defn- spreadsheet-rows [^Sheet sheet]
  (let [header-row   (.getRow sheet 0)
        column-count (if header-row (.getLastCellNum header-row) 0)
        last-row     (.getLastRowNum sheet)]
    (when (or (not (<= 1 column-count 100))
              (not (<= 1 last-row 10000))
              (> (* column-count (inc last-row)) 100000))
      (invalid-spreadsheet (tru "Excel files must have a header and data within the 100,000-cell limit.")))
    (let [header (mapv str/trim (spreadsheet-row header-row column-count))
          rows   (mapv #(spreadsheet-row (.getRow sheet (int %)) column-count) (range 1 (inc last-row)))]
      (when (or (some str/blank? header) (not= (count header) (count (distinct header))))
        (invalid-spreadsheet (tru "Excel column names must be non-empty and unique.")))
      (when (every? #(every? str/blank? %) rows)
        (invalid-spreadsheet (tru "The Excel worksheet does not contain data.")))
      (let [all-rows (into [header] rows)]
        (when (> (transduce (comp cat (map count)) + 0 all-rows) (* 10 1024 1024))
          (invalid-spreadsheet (tru "The Excel worksheet contains too much text.")))
        all-rows))))

(defn- convert-xlsx! [^File source ^File target]
  (check-workbook-size source)
  (with-open [workbook (WorkbookFactory/create source nil true)]
    (when-not (and (instance? XSSFWorkbook workbook) (= 1 (.getNumberOfSheets workbook)))
      (invalid-spreadsheet (tru "Upload an XLSX workbook with exactly one worksheet.")))
    (with-open [writer (io/writer target :encoding "UTF-8")]
      (csv/write-csv writer (spreadsheet-rows (.getSheetAt workbook 0)))))
  (when (> (.length target) upload/max-upload-size-bytes)
    (invalid-spreadsheet (tru "The converted Excel file is too large."))))

(defn- from-csv!
  "This helper function exists to make testing the POST /api/upload/csv endpoint easier."
  [{:keys [collection-id filename file]}]
  (try
    (let [uploads-db-settings (upload.settings/uploads-settings)
          model (upload/create-csv-upload! {:collection-id collection-id
                                            :filename      filename
                                            :file          file
                                            :schema-name   (:schema_name uploads-db-settings)
                                            :table-prefix  (:table_prefix uploads-db-settings)
                                            :db-id         (or (:db_id uploads-db-settings)
                                                               (throw (ex-info (tru "The uploads database is not configured.")
                                                                               {:status-code 422})))})]
      {:status  200
       :body    (:id model)
       :headers {"metabase-table-id" (str (:table-id model))}})
    (catch Throwable e
      {:status (or (-> e ex-data :status-code)
                   500)
       :body   {:message (or (ex-message e)
                             (tru "There was an error uploading the file"))}})
    (finally (io/delete-file file :silently))))

(defn- from-xlsx! [{:keys [filename file] :as args}]
  (let [converted (File/createTempFile "curves-upload-" ".csv")]
    (try
      (convert-xlsx! file converted)
      (from-csv! (assoc args :filename (str/replace filename #"(?i)\.xlsx$" ".csv") :file converted))
      (catch Exception e
        {:status (or (:status-code (ex-data e)) 422)
         :body {:message (if (:status-code (ex-data e))
                           (ex-message e)
                           (tru "The Excel workbook could not be read."))}})
      (finally
        (io/delete-file converted :silently)
        (io/delete-file file :silently)))))

;; TODO (Cam 2025-11-25) please add a response schema to this API endpoint, it makes it easier for our customers to
;; use our API + we will need it when we make auto-TypeScript-signature generation happen
;;
#_{:clj-kondo/ignore [:metabase/validate-defendpoint-has-response-schema]}
(api.macros/defendpoint :post "/csv"
  "Create a table and model populated with the values from the attached CSV, TSV, or single-sheet XLSX.
  Returns the model ID if successful.

  The file may be at most 50 MB; larger uploads are rejected with a 413 response."
  {:multipart {:max-file-size  upload/max-upload-size-bytes
               :max-file-count upload/max-upload-part-count}}
  [_route-params
   _query-params
   {collection-id :collection_id, :keys [file]}
   :- [:map {:closed true}
       [:collection_id [:maybe
                        {:decode/api (fn [collection-id]
                                       (when-not (= collection-id "root")
                                         collection-id))}
                        pos-int?]]
       [:file [:map {:closed true}
               [:filename :string]
               [:tempfile (ms/InstanceOfClass java.io.File)]]]]]
  ;; parse-long returns nil with "root" as the collection ID, which is what we want anyway
  (let [args {:collection-id collection-id
              :filename      (:filename file)
              :file          (:tempfile file)}]
    (if (re-find #"(?i)\.xlsx$" (:filename file))
      (from-xlsx! args)
      (from-csv! args))))
