#include "runtime.h"

int main(void) {
    TSC_INIT();
    if (true) {
        tsc_out_str("yes\n");
    }
    return 0;
}
