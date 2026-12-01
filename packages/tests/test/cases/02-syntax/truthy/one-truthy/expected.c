#include "runtime.h"

int main(void) {
    TSC_INIT();
    if (1) {
        tsc_out_str("yes\n");
    } else {
        tsc_out_str("no\n");
    }
    return 0;
}
