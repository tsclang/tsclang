#include "runtime.h"

typedef struct { bool debug; bool _sealed; } Config;

int main(void) {
    TSC_INIT();
    Config c = {0};
    c._sealed = true;
    c.debug = false;
    tsc_out_bool(c.debug);
    tsc_out_ch('\n');
    return 0;
}
