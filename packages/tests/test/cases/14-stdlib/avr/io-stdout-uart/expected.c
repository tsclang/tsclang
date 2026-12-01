#include "runtime.h"
#include "std/io.h"

int main(void) {
    TSC_INIT();
    _tsc_write_str_bytes(tsc_stdout(), STR_LIT("io-uart\n"));
    return 0;
}
