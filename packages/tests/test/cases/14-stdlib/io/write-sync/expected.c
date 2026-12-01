#include "runtime.h"
#include "std/io.h"

int main(void) {
    TSC_INIT();
    _tsc_write_str_bytes(tsc_stdout(), STR_LIT("sync-write\n"));
    return 0;
}
