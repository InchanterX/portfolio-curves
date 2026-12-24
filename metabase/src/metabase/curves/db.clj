(ns metabase.curves.db
  "Application-database access for the curves export."
  (:require
   [metabase.api.common :as api]
   [metabase.curves.settings :as curves.settings]
   [metabase.util.i18n :refer [tru]]
   [toucan2.core :as t2]))

(set! *warn-on-reflection* true)

(def ^:private mart-view-schema
  "Warehouse schema of the exported view."
  "mart")

(def ^:private mart-view-name
  "Warehouse view the export reads. Metabase syncs it like any user-facing table, so it identifies
  the warehouse database regardless of the connection's display name."
  "v_irrbb_curve")

(defn- warehouse-database-id-by-view
  "ID of the Database Metabase synced [[mart-view-schema]].[[mart-view-name]] from, the same source
  dashboards and questions use. The earliest synced table wins when several databases expose the view."
  []
  (:db_id (t2/select-one [:model/Table :db_id]
                         :schema   mart-view-schema
                         :name     mart-view-name
                         :active   true
                         {:order-by [[:id]]})))

(defn- warehouse-database-id-by-name
  "Name-based fallback for environments where the view has not been synced yet."
  []
  (some-> (t2/select-one :model/Database :name (curves.settings/curves-warehouse-database)) :id))

(defn warehouse-database-id
  "ID of the Database that serves the curves warehouse. Prefers the database Metabase synced
  `mart.v_irrbb_curve` from (works with any connection name, like user-facing queries); falls back
  to the connection named by [[curves.settings/curves-warehouse-database]]. Throws a 500 when
  neither exists."
  []
  (api/check-500
   (or (warehouse-database-id-by-view)
       (warehouse-database-id-by-name))
   (tru "Curves warehouse view {0}.{1} was not synced and database {2} is not configured."
        mart-view-schema
        mart-view-name
        (pr-str (curves.settings/curves-warehouse-database)))))
