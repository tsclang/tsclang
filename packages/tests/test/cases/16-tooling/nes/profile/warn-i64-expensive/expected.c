#include "runtime_nes.h"

int main(void) {
    TSC_INIT();
    int64_t x = 42LL;
    tsc_out_str("ok\n");
    return 0;
}
