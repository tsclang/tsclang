#include "runtime.h"

typedef struct { TscError _base; } IOError;
typedef struct { bool ok; union { String value; IOError error; }; } Result_string_IOError;

static IOError IOError_new(String msg) {
    IOError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_string_IOError readFile_string(String path) {
    return (Result_string_IOError){.ok = false, .error = IOError_new(STR_LIT("fail"))};
}

int main(void) {
    TSC_INIT();
    Result_string_IOError _res_0 = readFile_string(STR_LIT("x.txt"));
    if (!_res_0.ok) { tsc_panic("E409", _res_0.error._base.message); }
    String content = _res_0.value;
    tsc_out_string(content);
    tsc_out_ch('\n');
    return 0;
}
