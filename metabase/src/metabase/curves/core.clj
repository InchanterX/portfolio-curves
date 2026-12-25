(ns metabase.curves.core
  "Fetch curves from the warehouse database and normalize them for the external export contract.

  Discount factors use continuous compounding on the 100 scale:

    df = 100 * exp(-r * t)

  where `r` is the stressed rate in percent per annum divided by 100 and `t` is the bucket tenor in years. The
  `base` scenario carries a zero shift, so its stressed rate equals the base curve rate."
  (:require
   [metabase.api.common :as api]
   [metabase.curves.db :as curves.db]
   [metabase.driver.sql-jdbc.execute :as sql-jdbc.execute]
   [metabase.driver.util :as driver.u]
   [metabase.util.i18n :refer [tru]])
  (:import
   (java.sql Date)
   (java.time LocalDate)))

(set! *warn-on-reflection* true)

(def scenario-prefix
  "Predefined scenarios are stored with this methodology prefix; the export contract uses the short codes."
  "irrbb_excel_v1_")

(def ^:private expected-row-count
  "19 BCBS 368 buckets x 7 standard scenarios."
  (* 19 7))

(def ^:private latest-snapshot-sql
  "SELECT max(curve_date) AS latest FROM mart.v_irrbb_curve")

(def ^:private snapshot-rows-sql
  (str "SELECT bucket_no AS bucket_id, "
       "tenor_years::double precision AS tenor_years, "
       "replace(scenario_code, ?, '') AS scenario_code, "
       "stressed_pct::double precision AS rate_pct "
       "FROM mart.v_irrbb_curve "
       "WHERE curve_date = ? "
       "ORDER BY bucket_no, scenario_code"))

(defn discount-factor
  "Discount factor on the 100 scale for `rate-pct` (percent per annum) and `tenor-years`."
  ^double [rate-pct tenor-years]
  (* 100.0 (Math/exp (- (* (/ (double rate-pct) 100.0) (double tenor-years))))))

(defn load-rows
  "Raw export rows for `snapshot-date` from the warehouse, with discount factors computed. Public so tests can
  rebind the warehouse access."
  [^LocalDate snapshot-date]
  (into []
        (map (fn [{:keys [bucket_id tenor_years scenario_code rate_pct]}]
               {:bucket_id     (int bucket_id)
                :tenor_years   (float tenor_years)
                :scenario_code scenario_code
                :df            (discount-factor rate_pct tenor_years)}))
        (sql-jdbc.execute/reducible-query
         (driver.u/lib-database (curves.db/warehouse-database-id))
         [snapshot-rows-sql scenario-prefix (Date/valueOf snapshot-date)])))

(defn latest-snapshot-date
  "Latest curve date available in the warehouse, or nil when the warehouse has no curves."
  []
  (when-let [latest (:latest (first (into [] (sql-jdbc.execute/reducible-query
                                              (driver.u/lib-database (curves.db/warehouse-database-id))
                                              [latest-snapshot-sql]))))]
    (if (instance? LocalDate latest)
      latest
      (.toLocalDate ^Date latest))))

(defn export-rows
  "Normalized export rows for `snapshot-date` (a `LocalDate`), or the latest available date when nil. Returns
  `{:snapshot-date LocalDate :rows [...]}`. Throws 404 when no curves exist for the resolved date and 500 when the
  row set does not match the 19 x 7 contract grid."
  [snapshot-date]
  (let [snapshot-date (or snapshot-date
                          (api/check-404 (latest-snapshot-date)
                                         (tru "No curves found in the warehouse.")))
        rows          (load-rows snapshot-date)]
    (api/check-404 (seq rows)
                   (tru "No curves found for snapshot date {0}." snapshot-date))
    (api/check-500 (= expected-row-count (count rows))
                   (tru "Unexpected row count for snapshot date {0}: expected {1}, got {2}."
                        snapshot-date expected-row-count (count rows)))
    {:snapshot-date snapshot-date
     :rows          rows}))

(def ^:private market-sql
  (str "SELECT q.tenor_years::double precision AS tenor_years, "
       "q.rate_pct::double precision AS rate_pct, "
       "m.parallel_shift_pp, m.short_shift_pp, m.long_shift_pp "
       "FROM mart.v_curve q "
       "JOIN calc.curve_run r ON r.curve_id = q.curve_id "
       "JOIN app.methodology_version m ON m.id = r.methodology_id "
       "WHERE r.id = (SELECT DISTINCT curve_run_id FROM mart.v_irrbb_curve "
       "WHERE curve_date = ? AND source = 'cbr' AND curve_code = 'zcyc' AND currency_code = 'RUB') "
       "ORDER BY q.tenor_years"))

(defn market-curves
  "Return the scenario grid, original CBR quotes and shock parameters for the calculation date."
  [^LocalDate snapshot-date]
  (let [{:keys [rows]} (export-rows snapshot-date)
        quotes         (into [] (sql-jdbc.execute/reducible-query
                                 (driver.u/lib-database (curves.db/warehouse-database-id))
                                 [market-sql (Date/valueOf snapshot-date)]))
        params         (api/check-404 (first quotes) (tru "No market quotes found for this date."))]
    {:market {:report_date  (str snapshot-date)
              :source       "https://www.cbr.ru/"
              :stress_pp    {:parallel (:parallel_shift_pp params)
                             :short    (:short_shift_pp params)
                             :long     (:long_shift_pp params)}
              :zcyc_percent (mapv (juxt :tenor_years :rate_pct) quotes)}
     :rows   rows}))
