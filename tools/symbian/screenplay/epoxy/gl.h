/* SPDX-License-Identifier: GPL-2.0-or-later */
#define GL_GLEXT_PROTOTYPES 1
#include <GLES/gl.h>
#include <GLES/glext.h>
#include <GLES3/gl3.h>
#include <GLES2/gl2ext.h>

static int screenplay_buffer_read(GLenum target, size_t offset, void *dest, size_t length);

#define glBindFramebufferOES glBindFramebuffer
#define glBindRenderbufferOES glBindRenderbuffer
#define glBlendEquationOES glBlendEquation
#define glBlendEquationSeparateOES glBlendEquationSeparate
#define glBlendFuncSeparateOES glBlendFuncSeparate
#define glCheckFramebufferStatusOES glCheckFramebufferStatus
#define glDeleteFramebuffersOES glDeleteFramebuffers
#define glDeleteRenderbuffersOES glDeleteRenderbuffers
#define glFramebufferRenderbufferOES glFramebufferRenderbuffer
#define glFramebufferTexture2DOES glFramebufferTexture2D
#define glGenFramebuffersOES glGenFramebuffers
#define glGenRenderbuffersOES glGenRenderbuffers
#define glGenerateMipmapOES glGenerateMipmap
#define glGetFramebufferAttachmentParameterivOES glGetFramebufferAttachmentParameteriv
#define glGetRenderbufferParameterivOES glGetRenderbufferParameteriv
#define glIsFramebufferOES glIsFramebuffer
#define glIsRenderbufferOES glIsRenderbuffer
#define glRenderbufferStorageOES glRenderbufferStorage
#define glMapBufferRangeEXT glMapBufferRange
#define glUnmapBufferOES glUnmapBuffer
