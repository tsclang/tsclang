#include "runtime.h"

typedef struct { bool debug; int32_t maxRetries; } Config;

int main(void) {
    TSC_INIT();
    Config config = { .debug = true, .maxRetries = 3 };
    tsc_out_bool(config.debug);
    tsc_out_ch('\n');
    tsc_out_i32(config.maxRetries);
    tsc_out_ch('\n');
    return 0;
}
