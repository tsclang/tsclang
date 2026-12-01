#include "runtime.h"

int main(void) {
    TSC_INIT();
    if (true) tsc_out_str("ok\n");
    return 0;
}
