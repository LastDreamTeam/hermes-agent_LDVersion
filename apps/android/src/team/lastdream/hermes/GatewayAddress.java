package team.lastdream.hermes;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** Do not store URL credentials, authorization callbacks or browser fragments. */
final class GatewayAddress {
    private GatewayAddress() {}

    static String normalize(String input) {
        if (input == null || input.length() > 512) return null;
        String value = input.trim();
        if (!value.contains("://")) value = "https://" + value;
        try {
            URI uri = new URI(value).parseServerAuthority();
            String host = uri.getHost();
            int port = uri.getPort();
            String path = uri.getRawPath();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null ||
                    uri.getRawUserInfo() != null || uri.getRawQuery() != null ||
                    uri.getRawFragment() != null || uri.getRawAuthority().endsWith(":") ||
                    port == 0 || port > 65535 || host.length() > 253 ||
                    !path.matches("(/[A-Za-z0-9._~-]+)*/?") ||
                    !uri.normalize().equals(uri) || path.matches(".*/\\.{1,2}/?")) return null;
            if (!host.startsWith("[") && !host.matches("(?i).+\\.[a-z][a-z0-9-]*")) {
                // Reject ambiguous single labels, abbreviated IPs and octal notation.
                String[] parts = host.split("\\.", -1);
                if (parts.length != 4) return null;
                for (String part : parts) {
                    if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255) return null;
                }
            }
            return "https://" + host.toLowerCase(Locale.ROOT) +
                    (port == -1 || port == 443 ? "" : ":" + port) +
                    path + (path.endsWith("/") ? "" : "/");
        } catch (URISyntaxException | IllegalArgumentException ex) {
            return null;
        }
    }
}
