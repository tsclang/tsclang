#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 2;
    if (x == 1) {
        tsc_out_str("one\n");
    } else if (x == 2) {
        tsc_out_str("two\n");
    } else {
        tsc_out_str("other\n");
    }
    return 0;
}
