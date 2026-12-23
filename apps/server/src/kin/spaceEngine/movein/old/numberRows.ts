import * as SqlClient from "effect/sql/SqlClient";

export const targetless = (sql: SqlClient.SqlClient) =>
  sql`json_extract(r.fields_json, '$.target') IS NULL`;
