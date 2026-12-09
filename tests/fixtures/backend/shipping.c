/* Reference worker for the fixed shipping test contract and its canonical JSON frames. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <unistd.h>
#endif

int main(void) {
    char line[65538];
    unsigned sequence = 0;
    while (fgets(line, sizeof line, stdin)) {
        char id[37] = {0};
        const char *key = strstr(line, "\"id\":\"");
        const char *grams = strstr(line, "\"grams\":");
        if (!key || !grams || !strchr(line, '\n')) return 1;
        if (sscanf(key + 6, "%36[0-9a-f-]", id) != 1 || strlen(id) != 36) return 1;
        char *end = NULL;
        long weight = strtol(grams + 8, &end, 10);
        if (end == grams + 8 || weight < 0 || weight > 100000) return 1;
        if (weight == 99999) {
#ifdef _WIN32
            Sleep(3000);
#else
            sleep(3);
#endif
        }
        ++sequence;
        printf("{\"version\":1,\"id\":\"%s\",\"output\":{\"cents\":%ld,\"sequence\":%u}}\n",
               id, 100 + weight / 10, sequence);
        if (fflush(stdout) != 0) return 1;
    }
    return ferror(stdin) ? 1 : 0;
}
