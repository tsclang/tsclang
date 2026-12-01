#include "runtime.h"

int main(int argc, char **argv) {
    TSC_INIT();
    Array_string _argv = tsc_make_argv(argc, argv);
    tsc_out_u64((uint64_t)_argv.length);
    tsc_out_ch('\n');
    return 0;
}
