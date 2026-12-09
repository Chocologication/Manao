package com.manao.poc4.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * Real-MySQL test scaffold: {@link #create()} provisions a unique schema
 * (manao_stage6_&lt;uuid&gt;), migrates it with the classpath Flyway migrations and
 * drops the schema again on {@link #close()}. {@link #createAtVersion(String)} stops at a
 * numeric version so upgrade tests can apply later migrations on the same disposable schema.
 * A non-jdbc:mysql MANAO_DB_URL fails the suite up front (REAL_MYSQL_REQUIRED) so no test
 * can silently pass against an in-memory substitute.
 */
public final class JdbcStoreTestSupport implements AutoCloseable {
    private static final String DEFAULT_URL = "jdbc:mysql://127.0.0.1:3306/manao_poc4_test";
    private static final String DEFAULT_USER = "manao";
    private static final String MIGRATION_PATH = "db/migration";
    private static final Pattern VERSIONED_SQL = Pattern.compile("V([0-9]+(?:[._][0-9]+)*)__.+\\.sql");

    private final String schema;
    private final DataSource dataSource;

    public static JdbcStoreTestSupport create() {
        return open(null);
    }

    public static JdbcStoreTestSupport createAtVersion(String version) {
        if (version == null || !version.matches("[1-9][0-9]*")) {
            throw new IllegalArgumentException("version must be a test-specified numeric Flyway target");
        }
        return open(version);
    }

    public JdbcTemplate jdbc() {
        return new JdbcTemplate(dataSource);
    }

    public void migrateToLatest() {
        Flyway.configure().dataSource(dataSource)
            .locations("classpath:" + MIGRATION_PATH).load().migrate();
    }

    public void assertAtLatestMigration() {
        var highestSuccessful = jdbc().queryForList(
                "SELECT version FROM flyway_schema_history WHERE success = 1 AND version IS NOT NULL", String.class)
            .stream()
            .map(MigrationVersion::fromVersion)
            .max(Comparator.naturalOrder());
        assertThat(highestSuccessful).as("highest successful Flyway migration").contains(latestMigrationOnClasspath());
    }

    private static MigrationVersion latestMigrationOnClasspath() {
        try {
            var resources = new PathMatchingResourcePatternResolver().getResources("classpath*:" + MIGRATION_PATH + "/**/V*__*.sql");
            return Arrays.stream(resources)
                .map(Resource::getFilename)
                .filter(Objects::nonNull)
                .map(VERSIONED_SQL::matcher)
                .filter(matcher -> matcher.matches())
                .map(matcher -> MigrationVersion.fromVersion(matcher.group(1)))
                .max(Comparator.naturalOrder())
                .orElseThrow(() -> new AssertionError("no versioned SQL migrations in " + MIGRATION_PATH));
        } catch (IOException ex) {
            throw new AssertionError("cannot enumerate SQL migrations in " + MIGRATION_PATH, ex);
        }
    }

    @Override
    public void close() {
        try (Connection admin = dataSource.getConnection();
             Statement statement = admin.createStatement()) {
            statement.execute("DROP SCHEMA IF EXISTS " + schema);
        } catch (SQLException ex) {
            throw new AssertionError("cannot drop per-test schema " + schema, ex);
        }
    }

    private JdbcStoreTestSupport(String schema, DataSource dataSource) {
        this.schema = schema;
        this.dataSource = dataSource;
    }

    private static JdbcStoreTestSupport open(String targetVersion) {
        String url = System.getenv().getOrDefault("MANAO_DB_URL", DEFAULT_URL);
        if (!url.startsWith("jdbc:mysql:")) {
            throw new AssertionError("REAL_MYSQL_REQUIRED: MANAO_DB_URL must be jdbc:mysql, got " + url);
        }
        String user = System.getenv().getOrDefault("MANAO_DB_USERNAME", DEFAULT_USER);
        String pass = System.getenv().getOrDefault("MANAO_DB_PASSWORD", "");
        String schema = "manao_stage6_" + UUID.randomUUID().toString().replace("-", "");
        String schemaUrl = schemaUrl(url, schema);
        try (Connection admin = DriverManager.getConnection(url, user, pass);
             Statement statement = admin.createStatement()) {
            statement.execute("CREATE SCHEMA " + schema + " CHARACTER SET utf8mb4");
        } catch (SQLException ex) {
            throw new AssertionError("REAL_MYSQL_BLOCKED: cannot create per-test schema " + schema, ex);
        }
        try {
            var flyway = Flyway.configure().dataSource(schemaUrl, user, pass)
                .locations("classpath:" + MIGRATION_PATH);
            if (targetVersion != null) {
                flyway = flyway.target(targetVersion);
            }
            flyway.load().migrate();
        } catch (RuntimeException ex) {
            dropSchemaQuietly(schemaUrl, user, pass);
            throw new AssertionError("REAL_MYSQL_BLOCKED: Flyway migrate failed on " + schema, ex);
        }
        return new JdbcStoreTestSupport(schema, new DriverManagerDataSource(schemaUrl, user, pass));
    }

    /** Replaces the database name in the base URL with the per-test schema name. */
    private static String schemaUrl(String baseUrl, String schema) {
        int query = baseUrl.indexOf('?');
        String withoutQuery = query >= 0 ? baseUrl.substring(0, query) : baseUrl;
        String suffix = query >= 0 ? baseUrl.substring(query) : "";
        int slash = withoutQuery.lastIndexOf('/');
        String serverPart = slash >= 0 ? withoutQuery.substring(0, slash + 1) : withoutQuery + "/";
        return serverPart + schema + suffix;
    }

    private static void dropSchemaQuietly(String schemaUrl, String user, String pass) {
        int query = schemaUrl.indexOf('?');
        String withoutQuery = query >= 0 ? schemaUrl.substring(0, query) : schemaUrl;
        String schema = withoutQuery.substring(withoutQuery.lastIndexOf('/') + 1);
        try (Connection admin = DriverManager.getConnection(withoutQuery, user, pass);
             Statement statement = admin.createStatement()) {
            statement.execute("DROP SCHEMA IF EXISTS " + schema);
        } catch (SQLException ignored) {
            // best-effort cleanup of a partially provisioned schema
        }
    }
}
