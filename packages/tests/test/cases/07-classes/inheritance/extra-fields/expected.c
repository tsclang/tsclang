#include "runtime.h"

typedef struct { TscError _base; int32_t code; } MyError;

static MyError MyError_new(String msg) {
    MyError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    self.code = 42;
    return self;
}

static void MyError_free(MyError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

int main(void) {
    TSC_INIT();
    MyError _err_0 = MyError_new(STR_LIT("oops"));
    tsc_out_string(_err_0._base.message);
    tsc_out_ch('\n');
    tsc_out_i32(_err_0.code);
    tsc_out_ch('\n');
    MyError_free(&_err_0);
    return 0;
}
